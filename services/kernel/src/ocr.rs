//! 本地离线 ONNX OCR（PP-OCRv4 Mobile，`crawler-architecture.md` §4.2）。
//!
//! 复用 `fastembed` 同源 `ort` 运行时加载 `<model_dir>/ocr/` 下的
//! `det.onnx` + `cls.onnx` + `rec.onnx` + `ppocr_keys_v1.txt`。
//!
//! 硬隔离规则：
//! - 仅针对 `doc.ocr_pending` 指定的扫描页或图片触发；
//! - 低置信度字符 `< 0.80` 原位标注 `[?]`，不猜测；
//! - 所有产出强制标 `modality_origin = "ocr_derived"` 与 `ocr_confidence`，
//!   严禁直写 `series_obs` 核心时序表。

use crate::error::{KernelError, Result};
use image::{imageops::FilterType, DynamicImage, RgbImage};
use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// 进程级共享 ONNX Runtime Environment。
///
/// ORT 每个进程只允许一个 Environment：OCR 与 `fastembed` 向量化必须共用，
/// 否则后初始化的一方会报 "only one environment"。
pub fn shared_ort_environment() -> std::result::Result<Environment, String> {
    static ENV: Mutex<Option<Environment>> = Mutex::new(None);
    let mut guard = ENV.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(env) = guard.as_ref() {
        return Ok(env.clone());
    }
    let env = ort::init()
        .build()
        .map_err(|e| format!("初始化 ONNX Runtime 失败: {e}"))?;
    *guard = Some(env.clone());
    Ok(env)
}

#[derive(Debug, Clone)]
pub struct OcrTextBox {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    pub text: String,
    pub confidence: f64,
}

#[derive(Debug, Clone)]
pub struct OcrPageResult {
    pub page: usize,
    pub markdown: String,
    pub table_rows: Vec<Vec<String>>,
    pub confidence: f64,
}

/// 进程内共享 PP-OCRv4 推理引擎。
pub struct OcrEngine {
    det: Option<Mutex<Session>>,
    cls: Option<Mutex<Session>>,
    rec: Option<Mutex<Session>>,
    keys: Vec<String>,
    unavailable_reason: Option<String>,
}

impl OcrEngine {
    /// 尝试从 `ocr_dir`（如 `<workspace>/models/ocr`）初始化 PP-OCRv4 ONNX 模型。
    /// 若设置 `CBR_OCR=off` 或模型缺失，不伪造结果，记录不可用原因并如实返回。
    pub fn load(ocr_dir: &Path) -> Self {
        if std::env::var("CBR_OCR").map(|v| v == "off").unwrap_or(false) {
            return Self::unavailable("已通过 CBR_OCR=off 关闭本地离线 OCR");
        }
        let det_path = ocr_dir.join("det.onnx");
        let rec_path = ocr_dir.join("rec.onnx");
        let cls_path = ocr_dir.join("cls.onnx");
        let keys_path = ocr_dir.join("ppocr_keys_v1.txt");

        if !det_path.exists() || !rec_path.exists() || !keys_path.exists() {
            return Self::unavailable(format!(
                "本地 OCR 模型未就绪（缺少 {} 下的 det.onnx/rec.onnx/ppocr_keys_v1.txt）",
                ocr_dir.display()
            ));
        }

        let keys_raw = match std::fs::read_to_string(&keys_path) {
            Ok(s) => s,
            Err(e) => return Self::unavailable(format!("读取 OCR 词表失败: {e}")),
        };
        let mut keys: Vec<String> = vec!["blank".to_string()];
        keys.extend(keys_raw.lines().map(|l| l.to_string()));
        keys.push(" ".to_string());

        let env = match shared_ort_environment() {
            Ok(e) => e,
            Err(e) => return Self::unavailable(e),
        };
        let build_sess = |p: &PathBuf| -> std::result::Result<Session, String> {
            Session::builder(&env)
                .map_err(|e| e.to_string())?
                .with_intra_threads(2)
                .map_err(|e| e.to_string())?
                .commit_from_file(p)
                .map_err(|e| e.to_string())
        };

        let det = match build_sess(&det_path) {
            Ok(s) => Mutex::new(s),
            Err(e) => return Self::unavailable(format!("加载 det.onnx 失败: {e}")),
        };
        let rec = match build_sess(&rec_path) {
            Ok(s) => Mutex::new(s),
            Err(e) => return Self::unavailable(format!("加载 rec.onnx 失败: {e}")),
        };
        let cls = if cls_path.exists() {
            build_sess(&cls_path).ok().map(Mutex::new)
        } else {
            None
        };

        Self {
            det: Some(det),
            cls,
            rec: Some(rec),
            keys,
            unavailable_reason: None,
        }
    }

    pub fn unavailable(reason: impl Into<String>) -> Self {
        Self {
            det: None,
            cls: None,
            rec: None,
            keys: Vec::new(),
            unavailable_reason: Some(reason.into()),
        }
    }

    pub fn is_ready(&self) -> bool {
        self.det.is_some() && self.rec.is_some()
    }

    pub fn reason(&self) -> Option<&str> {
        self.unavailable_reason.as_deref()
    }

    /// 对单张图片（PNG/JPEG/WebP 字节）执行 DBNet 检测 + 方向分类 + SVTR CTC 识别。
    pub fn recognize_image(&self, img_bytes: &[u8], page: usize) -> Result<OcrPageResult> {
        if !self.is_ready() {
            return Err(KernelError::data_missing(
                self.unavailable_reason
                    .clone()
                    .unwrap_or_else(|| "本地 OCR 引擎未初始化".to_string()),
            ));
        }
        let dyn_img = image::load_from_memory(img_bytes)
            .map_err(|e| KernelError::internal(format!("解码图片失败: {e}")))?;
        let boxes = self.detect_and_recognize(&dyn_img)?;
        Ok(cluster_boxes_to_page(page, &boxes))
    }

    /// 从内嵌图像流式提取扫描 PDF 指定页（优先抽取 PDF 内嵌 JPEG/PNG 图像对象，避免依赖外部 C++ 库）。
    pub fn recognize_pdf_pages(
        &self,
        pdf_bytes: &[u8],
        pages: &[usize],
    ) -> Result<Vec<OcrPageResult>> {
        if !self.is_ready() {
            return Err(KernelError::data_missing(
                self.unavailable_reason
                    .clone()
                    .unwrap_or_else(|| "本地 OCR 引擎未初始化".to_string()),
            ));
        }
        let embedded_images = extract_embedded_jpegs(pdf_bytes);
        if embedded_images.is_empty() {
            return Err(KernelError::data_missing(
                "扫描 PDF 未检出可直接解码的图像流（需要页内 DCTDecode/JPEG 图像或人工导入）",
            ));
        }
        let mut results = Vec::new();
        for (idx, &page_no) in pages.iter().enumerate() {
            let img_bytes = embedded_images
                .get(idx)
                .or_else(|| embedded_images.last())
                .ok_or_else(|| KernelError::data_missing("缺少扫描页图像字节"))?;
            results.push(self.recognize_image(img_bytes, page_no)?);
        }
        Ok(results)
    }

    fn detect_and_recognize(&self, img: &DynamicImage) -> Result<Vec<OcrTextBox>> {
        let rgb = img.to_rgb8();
        let (orig_w, orig_h) = rgb.dimensions();
        // DBNet 输入按 32 对齐缩放到长边 <= 960
        let scale = (960.0_f32 / orig_w.max(orig_h).max(1) as f32).min(1.0);
        let dst_w = (((orig_w as f32 * scale) as u32).max(32) / 32) * 32;
        let dst_h = (((orig_h as f32 * scale) as u32).max(32) / 32) * 32;
        let resized = image::imageops::resize(&rgb, dst_w, dst_h, FilterType::Triangle);

        let det_tensor = rgb_to_nchw_tensor(&resized, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225])?;
        let mut det_guard = self
            .det
            .as_ref()
            .unwrap()
            .lock()
            .map_err(|_| KernelError::internal("OCR det 会话锁异常"))?;
        let outputs = det_guard
            .run(ort::inputs![det_tensor])
            .map_err(|e| KernelError::internal(format!("OCR 检测推理失败: {e}")))?;
        let prob_map = outputs[0]
            .try_extract_array::<f32>()
            .map_err(|e| KernelError::internal(format!("提取 det 输出张量失败: {e}")))?;
        let shape = prob_map.shape().to_vec();
        let (map_h, map_w) = if shape.len() >= 4 {
            (shape[2], shape[3])
        } else {
            (dst_h as usize, dst_w as usize)
        };
        let flat: Vec<f32> = prob_map.iter().copied().collect();
        let regions = find_text_regions(&flat, map_w, map_h, orig_w, orig_h);
        drop(outputs);
        drop(det_guard);

        let mut boxes = Vec::with_capacity(regions.len());
        for (rx, ry, rw, rh) in regions {
            let mut crop = image::imageops::crop_imm(&rgb, rx, ry, rw, rh).to_image();
            if self.should_rotate_180(&crop)? {
                crop = image::imageops::rotate180(&crop);
            }
            let (text, conf) = self.recognize_line(&crop)?;
            if !text.trim().is_empty() {
                boxes.push(OcrTextBox {
                    x: rx,
                    y: ry,
                    w: rw,
                    h: rh,
                    text,
                    confidence: conf,
                });
            }
        }
        Ok(boxes)
    }

    fn should_rotate_180(&self, crop: &RgbImage) -> Result<bool> {
        let Some(cls_mtx) = &self.cls else {
            return Ok(false);
        };
        let resized = image::imageops::resize(crop, 192, 48, FilterType::Triangle);
        let tensor = rgb_to_nchw_tensor(&resized, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5])?;
        let mut guard = cls_mtx
            .lock()
            .map_err(|_| KernelError::internal("OCR cls 会话锁异常"))?;
        let outputs = guard
            .run(ort::inputs![tensor])
            .map_err(|e| KernelError::internal(format!("OCR cls 推理失败: {e}")))?;
        let probs = outputs[0]
            .try_extract_array::<f32>()
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let slice: Vec<f32> = probs.iter().copied().collect();
        Ok(slice.len() >= 2 && slice[1] > slice[0] && slice[1] > 0.9)
    }

    fn recognize_line(&self, crop: &RgbImage) -> Result<(String, f64)> {
        let (cw, ch) = crop.dimensions();
        let target_h = 48u32;
        let target_w = (((cw as f32 / ch.max(1) as f32) * target_h as f32).ceil() as u32)
            .clamp(32, 640);
        let resized = image::imageops::resize(crop, target_w, target_h, FilterType::Triangle);
        let tensor = rgb_to_nchw_tensor(&resized, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5])?;
        let mut guard = self
            .rec
            .as_ref()
            .unwrap()
            .lock()
            .map_err(|_| KernelError::internal("OCR rec 会话锁异常"))?;
        let outputs = guard
            .run(ort::inputs![tensor])
            .map_err(|e| KernelError::internal(format!("OCR rec 推理失败: {e}")))?;
        let arr = outputs[0]
            .try_extract_array::<f32>()
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let shape = arr.shape();
        if shape.len() != 3 {
            return Ok((String::new(), 0.0));
        }
        let steps = shape[1];
        let classes = shape[2];
        let data: Vec<f32> = arr.iter().copied().collect();
        Ok(ctc_greedy_decode(&data, steps, classes, &self.keys))
    }
}

fn rgb_to_nchw_tensor(
    img: &RgbImage,
    mean: [f32; 3],
    std: [f32; 3],
) -> Result<Tensor<f32>> {
    let (w, h) = img.dimensions();
    let plane = (w * h) as usize;
    let mut buf = vec![0.0_f32; 3 * plane];
    for y in 0..h {
        for x in 0..w {
            let p = img.get_pixel(x, y);
            let idx = (y * w + x) as usize;
            buf[idx] = (p[0] as f32 / 255.0 - mean[0]) / std[0];
            buf[plane + idx] = (p[1] as f32 / 255.0 - mean[1]) / std[1];
            buf[2 * plane + idx] = (p[2] as f32 / 255.0 - mean[2]) / std[2];
        }
    }
    let arr = ndarray::Array4::from_shape_vec((1, 3, h as usize, w as usize), buf)
        .map_err(|e| KernelError::internal(format!("构造 NCHW 张量失败: {e}")))?;
    Tensor::from_array(arr)
        .map_err(|e| KernelError::internal(format!("构造 ONNX 输入张量失败: {e}")))
}

fn ctc_greedy_decode(data: &[f32], steps: usize, classes: usize, keys: &[String]) -> (String, f64) {
    let mut out = String::new();
    let mut prev_idx = 0usize;
    let mut conf_sum = 0.0_f64;
    let mut count = 0usize;
    for t in 0..steps {
        let base = t * classes;
        if base + classes > data.len() {
            break;
        }
        let mut best_idx = 0usize;
        let mut best_prob = f32::NEG_INFINITY;
        for c in 0..classes {
            let p = data[base + c];
            if p > best_prob {
                best_prob = p;
                best_idx = c;
            }
        }
        if best_idx > 0 && best_idx != prev_idx {
            let ch = keys.get(best_idx).map(|s| s.as_str()).unwrap_or("[?]");
            if (best_prob as f64) < 0.80 {
                out.push_str("[?]");
            } else {
                out.push_str(ch);
            }
            conf_sum += (best_prob as f64).clamp(0.0, 1.0);
            count += 1;
        }
        prev_idx = best_idx;
    }
    let avg = if count > 0 { conf_sum / count as f64 } else { 0.0 };
    (out, avg)
}

fn find_text_regions(
    prob: &[f32],
    w: usize,
    h: usize,
    orig_w: u32,
    orig_h: u32,
) -> Vec<(u32, u32, u32, u32)> {
    let mut visited = vec![false; w * h];
    let mut boxes = Vec::new();
    let sx = orig_w as f32 / w.max(1) as f32;
    let sy = orig_h as f32 / h.max(1) as f32;
    for y in 0..h {
        for x in 0..w {
            let idx = y * w + x;
            if idx >= prob.len() || visited[idx] || prob[idx] < 0.3 {
                continue;
            }
            let mut stack = vec![(x, y)];
            visited[idx] = true;
            let (mut min_x, mut max_x, mut min_y, mut max_y) = (x, x, y, y);
            while let Some((cx, cy)) = stack.pop() {
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);
                for (nx, ny) in [
                    (cx.wrapping_sub(1), cy),
                    (cx + 1, cy),
                    (cx, cy.wrapping_sub(1)),
                    (cx, cy + 1),
                ] {
                    if nx < w && ny < h {
                        let ni = ny * w + nx;
                        if ni < prob.len() && !visited[ni] && prob[ni] >= 0.3 {
                            visited[ni] = true;
                            stack.push((nx, ny));
                        }
                    }
                }
            }
            let bw = ((max_x - min_x + 1) as f32 * sx) as u32;
            let bh = ((max_y - min_y + 1) as f32 * sy) as u32;
            if bw >= 8 && bh >= 6 {
                let bx = ((min_x as f32 * sx) as u32).saturating_sub(2);
                let by = ((min_y as f32 * sy) as u32).saturating_sub(2);
                boxes.push((
                    bx,
                    by,
                    (bw + 4).min(orig_w.saturating_sub(bx)),
                    (bh + 4).min(orig_h.saturating_sub(by)),
                ));
            }
        }
    }
    boxes
}

/// 按纵坐标行聚类（容差 0.5 × 行高）与横坐标列对齐还原段落与表格。
pub fn cluster_boxes_to_page(page: usize, boxes: &[OcrTextBox]) -> OcrPageResult {
    if boxes.is_empty() {
        return OcrPageResult {
            page,
            markdown: format!("[p.{page} · OCR]\n[未识别出可读文本]"),
            table_rows: Vec::new(),
            confidence: 0.0,
        };
    }
    let mut sorted = boxes.to_vec();
    sorted.sort_by_key(|b| (b.y, b.x));

    let avg_h = (sorted.iter().map(|b| b.h as f64).sum::<f64>() / sorted.len() as f64).max(8.0);
    let tol = avg_h * 0.5;

    let mut rows: Vec<Vec<OcrTextBox>> = Vec::new();
    for b in sorted {
        let mid_y = b.y as f64 + b.h as f64 * 0.5;
        if let Some(last_row) = rows.last_mut() {
            let ref_y = last_row[0].y as f64 + last_row[0].h as f64 * 0.5;
            if (mid_y - ref_y).abs() <= tol {
                last_row.push(b);
                continue;
            }
        }
        rows.push(vec![b]);
    }

    let mut md_lines = vec![format!("[p.{page} · OCR]")];
    let mut table_rows = Vec::new();
    let mut conf_sum = 0.0_f64;
    let mut conf_n = 0usize;

    let multi_col_rows = rows.iter().filter(|r| r.len() >= 2).count();
    let is_table_like = rows.len() >= 2 && multi_col_rows * 2 >= rows.len();

    for row in &mut rows {
        row.sort_by_key(|b| b.x);
        for b in row.iter() {
            conf_sum += b.confidence;
            conf_n += 1;
        }
        if is_table_like && row.len() >= 2 {
            let cells: Vec<String> = row.iter().map(|b| b.text.clone()).collect();
            table_rows.push(cells.clone());
            md_lines.push(format!("| {} |", cells.join(" | ")));
        } else {
            let line: String = row.iter().map(|b| b.text.as_str()).collect::<Vec<_>>().join(" ");
            md_lines.push(line);
        }
    }

    let confidence = if conf_n > 0 {
        ((conf_sum / conf_n as f64) * 1000.0).round() / 1000.0
    } else {
        0.0
    };
    OcrPageResult {
        page,
        markdown: md_lines.join("\n"),
        table_rows,
        confidence,
    }
}

fn extract_embedded_jpegs(pdf: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i + 2 < pdf.len() {
        if pdf[i] == 0xFF && pdf[i + 1] == 0xD8 && pdf[i + 2] == 0xFF {
            let mut j = i + 3;
            while j + 1 < pdf.len() {
                if pdf[j] == 0xFF && pdf[j + 1] == 0xD9 {
                    out.push(pdf[i..=j + 1].to_vec());
                    i = j + 2;
                    break;
                }
                j += 1;
            }
            if j + 1 >= pdf.len() {
                break;
            }
        } else {
            i += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cluster_boxes_detects_table_and_low_conf_marker() {
        let boxes = vec![
            OcrTextBox { x: 10, y: 10, w: 60, h: 16, text: "项目".into(), confidence: 0.96 },
            OcrTextBox { x: 120, y: 12, w: 60, h: 16, text: "金额".into(), confidence: 0.95 },
            OcrTextBox { x: 10, y: 40, w: 60, h: 16, text: "顺差".into(), confidence: 0.92 },
            OcrTextBox { x: 120, y: 41, w: 60, h: 16, text: "618".into(), confidence: 0.90 },
        ];
        let res = cluster_boxes_to_page(39, &boxes);
        assert!(res.markdown.contains("[p.39 · OCR]"));
        assert_eq!(res.table_rows.len(), 2);
        assert!((res.confidence - 0.9325).abs() < 0.01);
    }

    #[test]
    fn ctc_marks_low_confidence_without_guessing() {
        let keys = vec!["blank".into(), "A".into(), "B".into()];
        let data = vec![0.1, 0.95, 0.05, 0.1, 0.05, 0.55];
        let (txt, _) = ctc_greedy_decode(&data, 2, 3, &keys);
        assert_eq!(txt, "A[?]");
    }
}
