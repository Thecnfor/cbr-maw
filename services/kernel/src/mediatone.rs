//! 媒体基调（MediaTone）自动聚合与确定性核算引擎（crawler-architecture.md §2.3 / §5.5.6）。
//!
//! 规则：
//! 1. 按 18:00 +08:00 交易日切 `[T-1 18:00:01, T 18:00:00 +08:00]` 归桶；
//! 2. 按 `simhash_cluster_id` 对同源通稿聚类折叠，每簇仅计 1 次；
//! 3. 确定性双语词典 `fin-lexicon-v2.0`（含否定反转窗口）；
//! 4. 有效独立簇数 `N < min_clusters(5)` 时置 `degraded = true`、数值留空（绝不填 0）。

use crate::error::{KernelError, Result};
use crate::numeric::r;
use crate::workspace::Workspace;
use chrono::{DateTime, Duration, FixedOffset, NaiveDate, NaiveTime};
use duckdb::Connection;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const LEXICON_VERSION: &str = "fin-lexicon-v2.0";
pub const MIN_CLUSTERS: usize = 5;

const POS_WORDS: &[&str] = &[
    "稳健", "增长", "流动性充裕", "支持", "回暖", "韧性", "顺差", "企稳", "降准", "宽松",
    "resilient", "growth", "easing", "stabilize", "recovery", "surplus", "ample liquidity",
];

const NEG_WORDS: &[&str] = &[
    "暴跌", "收紧", "违约", "外流", "震荡", "风险", "加息", "贬值", "恐慌", "危机", "承压", "抛售",
    "default", "outflow", "tightening", "crash", "volatility", "selloff", "depreciation", "stress",
];

const NEGATORS: &[&str] = &["未见", "并未", "没有", "并非", "未发生", "未出现", "no ", "not ", "without "];
const POST_MITIGATORS: &[&str] = &["可控", "缓解", "消除", "减轻", "消退", "resolved", "contained"];

/// 计算 64-bit SimHash，用于通稿近似去重与簇聚合。
pub fn simhash64(text: &str) -> u64 {
    let mut weights = [0i64; 64];
    let tokens = crate::kb::tokenize(text);
    for tok in tokens {
        let h = fnv1a_64(tok.as_bytes());
        for (bit, w) in weights.iter_mut().enumerate() {
            if (h >> bit) & 1 == 1 {
                *w += 1;
            } else {
                *w -= 1;
            }
        }
    }
    let mut out = 0u64;
    for (bit, &w) in weights.iter().enumerate() {
        if w > 0 {
            out |= 1u64 << bit;
        }
    }
    out
}

pub fn hamming_distance(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325u64;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// 确定性双语金融词典打分，返回 `s_i = (pos - neg) / max(1, pos + neg)`。
pub fn score_document(text: &str) -> f64 {
    let low = text.to_lowercase();
    let mut pos = 0.0_f64;
    let mut neg = 0.0_f64;
    for &w in POS_WORDS {
        if let Some(idx) = low.find(w) {
            if has_negator_before(&low, idx) {
                neg += 1.0;
            } else {
                pos += 1.0;
            }
        }
    }
    for &w in NEG_WORDS {
        if let Some(idx) = low.find(w) {
            if has_negator_before(&low, idx) || has_mitigator_after(&low, idx + w.len()) {
                pos += 0.5;
            } else {
                neg += 1.0;
            }
        }
    }
    let denom = (pos + neg).max(1.0);
    (pos - neg) / denom
}

fn has_negator_before(low: &str, idx: usize) -> bool {
    let start = idx.saturating_sub(18);
    // 确保切在 UTF-8 边界上
    let mut safe_start = start;
    while safe_start < idx && !low.is_char_boundary(safe_start) {
        safe_start += 1;
    }
    let window = &low[safe_start..idx];
    NEGATORS.iter().any(|n| window.contains(n))
}

fn has_mitigator_after(low: &str, after_idx: usize) -> bool {
    let max_end = (after_idx + 12).min(low.len());
    let mut safe_end = max_end;
    while safe_end > after_idx && !low.is_char_boundary(safe_end) {
        safe_end -= 1;
    }
    let window = &low[after_idx..safe_end];
    POST_MITIGATORS.iter().any(|m| window.contains(m))
}

/// 按 18:00 +08:00 交易日切：18:00:00 及之前归当日，之后归下一自然日。
pub fn trading_obs_date(available_at: &str) -> Option<NaiveDate> {
    let offset8 = FixedOffset::east_opt(8 * 3600)?;
    if let Ok(dt) = DateTime::parse_from_rfc3339(available_at) {
        let local = dt.with_timezone(&offset8);
        let cutoff = NaiveTime::from_hms_opt(18, 0, 0)?;
        if local.time() > cutoff {
            return Some(local.date_naive() + Duration::days(1));
        }
        return Some(local.date_naive());
    }
    let day_str = available_at.get(0..10)?;
    NaiveDate::parse_from_str(day_str, "%Y-%m-%d").ok()
}

/// 重算指定交易日集合的 `mediatone_daily` 与 `series_obs`（须在单写者事务内调用）。
pub fn recompute_dates(conn: &Connection, dates: &BTreeSet<String>) -> Result<Vec<String>> {
    let mut updated = Vec::new();
    for obs_date in dates {
        let Ok(d) = NaiveDate::parse_from_str(obs_date, "%Y-%m-%d") else {
            continue;
        };
        let prev_d = d - Duration::days(1);
        let win_start = format!("{prev_d} 18:00:01");
        let win_end = format!("{d} 18:00:00");
        let release_ts = format!("{d} 18:00:00");

        for domain_bucket in ["cn", "global"] {
            let domain_filter = if domain_bucket == "cn" {
                "(domain = 'media' OR domain = 'cn' OR source_id LIKE 'people%' OR source_id LIKE 'stcn%' OR source_id LIKE 'cls%' OR source_id LIKE 'em_%')"
            } else {
                "(domain = 'global' OR source_id LIKE 'rss_wsj%' OR source_id LIKE 'cnbc%' OR source_id LIKE 'marketwatch%' OR source_id LIKE 'gdelt%')"
            };
            let sql = format!(
                "SELECT doc_id, COALESCE(simhash_cluster_id, doc_id), COALESCE(markdown_body, body, title, '') \
                 FROM documents \
                 WHERE category = 'media_tone' AND COALESCE(pit_grade, 'strict') != 'unverified_publish_time' \
                   AND available_at >= CAST(? AS TIMESTAMP) AND available_at <= CAST(? AS TIMESTAMP) \
                   AND {domain_filter}"
            );
            let mut stmt = conn
                .prepare(&sql)
                .map_err(|e| KernelError::internal(e.to_string()))?;
            let mut rows = stmt
                .query(duckdb::params![win_start, win_end])
                .map_err(|e| KernelError::internal(e.to_string()))?;

            let mut cluster_scores: BTreeMap<String, Vec<f64>> = BTreeMap::new();
            let mut doc_ids: Vec<String> = Vec::new();
            while let Some(row) = rows
                .next()
                .map_err(|e| KernelError::internal(e.to_string()))?
            {
                let doc_id: String = row.get(0).unwrap_or_default();
                let cluster_id: String = row.get(1).unwrap_or_else(|_| doc_id.clone());
                let text: String = row.get(2).unwrap_or_default();
                let s = score_document(&text);
                cluster_scores.entry(cluster_id).or_default().push(s);
                doc_ids.push(doc_id);
            }
            drop(rows);
            drop(stmt);

            let raw_doc_count = doc_ids.len() as i64;
            if raw_doc_count == 0 {
                continue;
            }
            let cluster_means: Vec<f64> = cluster_scores
                .values()
                .map(|vals| vals.iter().sum::<f64>() / vals.len().max(1) as f64)
                .collect();
            let cluster_count = cluster_means.len();
            let degraded = cluster_count < MIN_CLUSTERS;

            let (tone, pos_ratio, neg_ratio, disp) = if degraded {
                (None, None, None, None)
            } else {
                let n = cluster_count as f64;
                let mean = cluster_means.iter().sum::<f64>() / n;
                let pr = cluster_means.iter().filter(|&&v| v > 0.0).count() as f64 / n;
                let nr = cluster_means.iter().filter(|&&v| v < 0.0).count() as f64 / n;
                let var = cluster_means
                    .iter()
                    .map(|&v| (v - mean).powi(2))
                    .sum::<f64>()
                    / n;
                (
                    r(mean),
                    r(pr),
                    r(nr),
                    r(var.sqrt()),
                )
            };

            conn.execute(
                "INSERT INTO mediatone_daily(obs_date, domain, release_time, media_tone, positive_ratio, negative_ratio, dispersion, raw_doc_count, cluster_count, degraded, lexicon_version, doc_ids_json) \
                 VALUES (CAST(? AS DATE), ?, CAST(? AS TIMESTAMP), ?, ?, ?, ?, ?, ?, ?, ?, ?) \
                 ON CONFLICT(obs_date, domain) DO UPDATE SET \
                   release_time=excluded.release_time, media_tone=excluded.media_tone, \
                   positive_ratio=excluded.positive_ratio, negative_ratio=excluded.negative_ratio, \
                   dispersion=excluded.dispersion, raw_doc_count=excluded.raw_doc_count, \
                   cluster_count=excluded.cluster_count, degraded=excluded.degraded, \
                   lexicon_version=excluded.lexicon_version, doc_ids_json=excluded.doc_ids_json",
                duckdb::params![
                    obs_date,
                    domain_bucket,
                    release_ts,
                    tone,
                    pos_ratio,
                    neg_ratio,
                    disp,
                    raw_doc_count,
                    cluster_count as i64,
                    degraded,
                    LEXICON_VERSION,
                    serde_json::to_string(&doc_ids).unwrap_or_else(|_| "[]".to_string()),
                ],
            )
            .map_err(|e| KernelError::internal(e.to_string()))?;

            // 仅样本充足时写入 series_obs；degraded 绝不填 0。
            if let Some(tone_val) = tone {
                let series_id = format!("sentiment.{domain_bucket}.media_tone");
                conn.execute(
                    "INSERT INTO series_obs(series_id, obs_date, value, release_time, source, unit) \
                     VALUES (?, CAST(? AS DATE), ?, CAST(? AS TIMESTAMP), ?, 'score') \
                     ON CONFLICT(series_id, obs_date) DO UPDATE SET value=excluded.value, release_time=excluded.release_time",
                    duckdb::params![series_id, obs_date, tone_val, release_ts, LEXICON_VERSION],
                )
                .map_err(|e| KernelError::internal(e.to_string()))?;
            }
            if !updated.contains(obs_date) {
                updated.push(obs_date.clone());
            }
        }
    }
    Ok(updated)
}

/// 查询确定性 MediaTone 序列（走只读连接池，强制 `release_time <= as_of`）。
pub fn compute(ws: &Workspace, params: &Value) -> Result<Value> {
    let as_of = params
        .get("as_of")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            KernelError::invalid_params("mediatone.compute 必须显式提供 as_of")
                .with_detail(json!({"reason": "缺少必填参数 as_of", "field": "as_of"}))
        })?;
    let domain = params
        .get("domain")
        .and_then(|v| v.as_str())
        .unwrap_or("cn");
    let start = params.get("start").and_then(|v| v.as_str());
    let end = params.get("end").and_then(|v| v.as_str());
    let as_of_ts = crate::pit::as_of_end_of_day(as_of);

    let ro = ws.read_conn()?;
    let mut sql = "SELECT CAST(obs_date AS VARCHAR), CAST(release_time AS VARCHAR), media_tone, positive_ratio, negative_ratio, dispersion, raw_doc_count, cluster_count, degraded \
                   FROM mediatone_daily WHERE domain = ? AND release_time <= CAST(? AS TIMESTAMP)".to_string();
    let mut args: Vec<String> = vec![domain.to_string(), as_of_ts];
    if let Some(s) = start {
        sql.push_str(" AND obs_date >= CAST(? AS DATE)");
        args.push(s.to_string());
    }
    if let Some(e) = end {
        sql.push_str(" AND obs_date <= CAST(? AS DATE)");
        args.push(e.to_string());
    }
    sql.push_str(" ORDER BY obs_date ASC");

    let mut stmt = ro.prepare(&sql).map_err(|e| KernelError::internal(e.to_string()))?;
    let refs: Vec<&dyn duckdb::ToSql> = args.iter().map(|s| s as &dyn duckdb::ToSql).collect();
    let mut rows = stmt.query(refs.as_slice()).map_err(|e| KernelError::internal(e.to_string()))?;
    let mut series = Vec::new();
    while let Some(row) = rows.next().map_err(|e| KernelError::internal(e.to_string()))? {
        series.push(json!({
            "obs_date": row.get::<usize, String>(0).unwrap_or_default(),
            "release_time": row.get::<usize, String>(1).unwrap_or_default(),
            "media_tone": row.get::<usize, Option<f64>>(2).ok().flatten(),
            "positive_ratio": row.get::<usize, Option<f64>>(3).ok().flatten(),
            "negative_ratio": row.get::<usize, Option<f64>>(4).ok().flatten(),
            "dispersion": row.get::<usize, Option<f64>>(5).ok().flatten(),
            "raw_doc_count": row.get::<usize, i64>(6).unwrap_or(0),
            "cluster_count": row.get::<usize, i64>(7).unwrap_or(0),
            "degraded": row.get::<usize, bool>(8).unwrap_or(true),
        }));
    }
    Ok(json!({
        "lexicon_version": LEXICON_VERSION,
        "min_clusters": MIN_CLUSTERS,
        "series": series,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trading_cutoff_moves_after_18_to_next_day() {
        let d1 = trading_obs_date("2026-12-06T17:59:00+08:00").unwrap();
        let d2 = trading_obs_date("2026-12-06T18:01:00+08:00").unwrap();
        assert_eq!(d1.to_string(), "2026-12-06");
        assert_eq!(d2.to_string(), "2026-12-07");
    }

    #[test]
    fn negation_flips_sentiment_score() {
        assert!(score_document("市场暴跌，存在严重违约风险") < 0.0);
        assert!(score_document("当前并未出现违约，风险可控") > 0.0);
    }

    #[test]
    fn insufficient_clusters_marks_degraded_without_zero_fill() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = Workspace::open(&tmp.path().join("ws.duckdb")).unwrap();
        ws.conn
            .execute(
                "INSERT INTO documents(doc_id, source_id, category, domain, available_at, pit_grade, markdown_body) \
                 VALUES ('d1', 'cls_1', 'media_tone', 'cn', TIMESTAMP '2026-12-06 10:00:00', 'strict', '市场稳健增长')",
                [],
            )
            .unwrap();
        let mut dates = BTreeSet::new();
        dates.insert("2026-12-06".to_string());
        recompute_dates(&ws.conn, &dates).unwrap();

        let out = compute(&ws, &json!({"as_of": "2026-12-06", "domain": "cn"})).unwrap();
        let pt = &out["series"][0];
        assert_eq!(pt["degraded"], true);
        assert!(pt["media_tone"].is_null(), "样本簇不足绝不得填 0");
        assert_eq!(ws.scalar_i64("SELECT count(*) FROM series_obs").unwrap(), 0);
    }
}
