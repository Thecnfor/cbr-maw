package extract

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"cbr-maw/services/collector/internal/clean"
	"cbr-maw/services/collector/internal/parse"
)

// ToTablesMeta 生成返回信封所需的精简表格元信息。
func ToTablesMeta(tables []DocTable) []TableMeta {
	out := make([]TableMeta, 0, len(tables))
	for _, t := range tables {
		out = append(out, TableMeta{
			TableID:        t.TableID,
			Caption:        t.Caption,
			UnitHint:       t.UnitHint,
			Headers:        t.Headers,
			RowCount:       len(t.Rows),
			ModalityOrigin: t.ModalityOrigin,
		})
	}
	return out
}

// CompileByContentType 按 MIME 或扩展名统一分发至 HTML / DOCX / PDF / XML / JSON / 纯文本预处理器。
func CompileByContentType(raw []byte, contentType, filename string, xhrJSON []byte, opts Options) (*StructuredDocumentV1, error) {
	ct := strings.ToLower(contentType)
	ext := strings.ToLower(filepath.Ext(filename))
	if ext == "" && opts.URL != "" {
		cleanURL := strings.Split(opts.URL, "?")[0]
		ext = strings.ToLower(filepath.Ext(cleanURL))
	}

	switch {
	case strings.Contains(ct, "application/pdf") || ext == ".pdf" || bytes.HasPrefix(raw, []byte("%PDF-")):
		return CompilePDF(raw, opts)
	case strings.Contains(ct, "wordprocessingml") || ext == ".docx":
		return CompileDOCX(raw, opts)
	case strings.Contains(ct, "image/png") || ext == ".png":
		return CompileImage(raw, "image/png", opts), nil
	case strings.Contains(ct, "image/jpeg") || ext == ".jpg" || ext == ".jpeg":
		return CompileImage(raw, "image/jpeg", opts), nil
	case strings.Contains(ct, "image/webp") || ext == ".webp":
		return CompileImage(raw, "image/webp", opts), nil
	case strings.Contains(ct, "application/json") || ext == ".json":
		return CompileJSONDocument(raw, opts)
	case strings.Contains(ct, "xml") || strings.Contains(ct, "rss") || strings.Contains(ct, "atom") || ext == ".xml" || ext == ".rss":
		return CompileRSSDocument(raw, opts)
	case ext == ".md" || ext == ".txt" || strings.Contains(ct, "text/plain") || strings.Contains(ct, "text/markdown"):
		return CompilePlainText(raw, opts)
	default:
		return CompileHTML(raw, xhrJSON, opts)
	}
}

// CompileImage 为独立数据长图/图表截图构造待 OCR 文档，标记 ocr_pending 交 Rust 识别。
func CompileImage(raw []byte, mimeType string, opts Options) *StructuredDocumentV1 {
	rawSHA := clean.SHA256Hex(raw)
	canonical := defaultStr(opts.FinalURL, opts.URL)
	if canonical == "" {
		canonical = "upload://" + defaultStr(opts.SourceID, "user_attachment") + "/" + rawSHA
	}
	docID := "doc_" + clean.SHA256String(canonical + "|" + rawSHA)[:16]
	snapID := defaultStr(opts.SnapID, "snap_"+clean.SHA256String(canonical + "|" + opts.FetchedAt)[:16])
	return &StructuredDocumentV1{
		SchemaVersion:   "structured_doc.v1",
		DocID:           docID,
		SnapID:          snapID,
		SourceID:        defaultStr(opts.SourceID, "ad_hoc_osint"),
		Category:        defaultStr(opts.Category, "osint_general"),
		Domain:          defaultStr(opts.Domain, "osint"),
		CanonicalURL:    canonical,
		FinalURL:        canonical,
		Title:           defaultStr(filepath.Base(canonical), canonical),
		PublishTime:     nil,
		UpdatedTime:     nil,
		FetchedAt:       opts.FetchedAt,
		AvailableAt:     opts.FetchedAt,
		ReleaseTimeRule: defaultStr(opts.ReleaseRule, "unverified_publish_time: image_ocr_pending"),
		PitGrade:        "unverified_publish_time",
		ModalityOrigin:  "ocr_derived",
		OcrPending: &OcrPending{
			RawBlobSHA256: rawSHA,
			MimeType:      mimeType,
			Pages:         []int{1},
		},
		SummaryLead:  "[图片内容待本地离线 OCR 识别]",
		Outline:      []OutlineSection{},
		MarkdownBody: "[图片内容待本地离线 OCR 识别]",
		Tables:       []DocTable{},
		Links:        []DocLink{},
		Provenance: DocProvenance{
			FetchMode:   defaultStr(opts.FetchMode, "static"),
			HTTPStatus:  opts.HTTPStatus,
			RawSHA256:   rawSHA,
			ContentHash: rawSHA,
			Encoding:    "binary",
			Untrusted:   true,
		},
		Quality: DocQuality{CharCount: 0, TableCount: 0},
	}
}

// maxDOCXXMLBytes 限制解压后的 word/document.xml 大小，防止 ZIP 炸弹耗尽内存。
const maxDOCXXMLBytes int64 = 32 << 20

// CompileDOCX 纯 Go 标准库解压 word/document.xml，提取标题样式与 <w:tbl> 表格。
func CompileDOCX(raw []byte, opts Options) (*StructuredDocumentV1, error) {
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "DOCX 压缩包损坏: " + err.Error()}
	}
	var docXML []byte
	for _, f := range zr.File {
		if f.Name == "word/document.xml" {
			rc, err := f.Open()
			if err != nil {
				return nil, &GateError{Kind: "E_PARSE", Reason: "无法打开 word/document.xml: " + err.Error()}
			}
			docXML, err = io.ReadAll(io.LimitReader(rc, maxDOCXXMLBytes+1))
			rc.Close()
			if err != nil {
				return nil, &GateError{Kind: "E_PARSE", Reason: "读取 word/document.xml 失败: " + err.Error()}
			}
			if int64(len(docXML)) > maxDOCXXMLBytes {
				return nil, &GateError{Kind: "E_PARSE", Reason: "word/document.xml 超过 32MB 安全上限"}
			}
			break
		}
	}
	if len(docXML) == 0 {
		return nil, &GateError{Kind: "E_PARSE", Reason: "DOCX 缺少 word/document.xml"}
	}

	b := newDocBuilder(resolveBaseURL(opts.FinalURL, opts.URL))
	if err := parseDocxXML(docXML, &b); err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "解析 DOCX XML 失败: " + err.Error()}
	}
	mdBody := redactSecrets(b.finalizeMarkdown())
	outline := recomputeOutlineLines(b.outline, mdBody)
	title := defaultStr(filepath.Base(defaultStr(opts.FinalURL, opts.URL)), "DOCX 文档")
	if len(outline) > 0 && outline[0].Heading != "正文" {
		title = outline[0].Heading
	}
	return finalizeNonHTMLDoc(raw, "utf-8", title, mdBody, outline, b.tables, b.links, nil, nil, "digital_native", nil, opts), nil
}

func parseDocxXML(data []byte, b *docBuilder) error {
	dec := xml.NewDecoder(bytes.NewReader(data))
	var inPara, inTable, inRow, inCell, inText, inStyle bool
	var curPara strings.Builder
	var curStyle string
	var curCell strings.Builder
	var curRow []string
	var curTbl [][]string

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "tbl":
				inTable = true
				curTbl = nil
			case "tr":
				if inTable {
					inRow = true
					curRow = nil
				}
			case "tc":
				if inRow {
					inCell = true
					curCell.Reset()
				}
			case "p":
				if !inTable {
					inPara = true
					curPara.Reset()
					curStyle = ""
				}
			case "pStyle":
				if inPara {
					for _, a := range t.Attr {
						if a.Name.Local == "val" {
							curStyle = a.Value
						}
					}
				}
				_ = inStyle
			case "t":
				inText = true
			}
		case xml.CharData:
			if inText {
				s := string(t)
				if inCell {
					curCell.WriteString(s)
				} else if inPara {
					curPara.WriteString(s)
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p":
				if !inTable && inPara {
					inPara = false
					txt := normalizeInline(curPara.String())
					if txt != "" {
						if lvl := docxHeadingLevel(curStyle); lvl > 0 {
							b.addHeading(lvl, txt)
						} else {
							b.addParagraph(txt)
						}
					}
				} else if inCell && curCell.Len() > 0 {
					curCell.WriteByte(' ')
				}
			case "tc":
				if inCell {
					inCell = false
					curRow = append(curRow, normalizeInline(curCell.String()))
				}
			case "tr":
				if inRow {
					inRow = false
					if len(curRow) > 0 {
						curTbl = append(curTbl, curRow)
					}
				}
			case "tbl":
				if inTable {
					inTable = false
					appendGridTable(b, curTbl)
				}
			}
		}
	}
	return nil
}

func docxHeadingLevel(style string) int {
	low := strings.ToLower(style)
	for i := 1; i <= 4; i++ {
		if strings.Contains(low, fmt.Sprintf("heading%d", i)) || strings.Contains(low, fmt.Sprintf("标题%d", i)) || low == fmt.Sprintf("%d", i) {
			return i
		}
	}
	return 0
}

func appendGridTable(b *docBuilder, grid [][]string) {
	if len(grid) < 2 {
		for _, r := range grid {
			b.addParagraph(strings.Join(r, " | "))
		}
		return
	}
	secID := b.ensureSection()
	b.tblCounter++
	tableID := fmt.Sprintf("tbl-%02d", b.tblCounter)
	headers := grid[0]
	colCount := len(headers)
	rows := make([][]TableCell, 0, len(grid)-1)
	colTypes := make([]string, colCount)
	for i := range colTypes {
		colTypes[i] = "text"
	}
	for _, r := range grid[1:] {
		rowCells := make([]TableCell, colCount)
		for c := 0; c < colCount; c++ {
			rawVal := ""
			if c < len(r) {
				rawVal = strings.TrimSpace(r[c])
			}
			cell := TableCell{Raw: rawVal}
			if !clean.IsJunk(rawVal) {
				if num, ok := clean.ParseNumber(rawVal); ok {
					v := num
					cell.Num = &v
					colTypes[c] = "number"
				}
			}
			rowCells[c] = cell
		}
		rows = append(rows, rowCells)
	}
	b.tables = append(b.tables, DocTable{
		TableID:        tableID,
		SectionID:      secID,
		Caption:        "",
		ModalityOrigin: "digital_native",
		Headers:        headers,
		ColumnTypes:    colTypes,
		Rows:           rows,
		Footnotes:      []string{},
	})
	var md strings.Builder
	md.WriteString("| " + strings.Join(headers, " | ") + " |\n")
	sep := make([]string, colCount)
	for i := range sep {
		sep[i] = "---"
	}
	md.WriteString("| " + strings.Join(sep, " | ") + " |\n")
	limit := len(rows)
	if limit > 5 && (colCount > 8 || len(rows) > 30) {
		limit = 5
	}
	for i := 0; i < limit; i++ {
		vals := make([]string, colCount)
		for c := 0; c < colCount; c++ {
			vals[c] = rows[i][c].Raw
		}
		md.WriteString("| " + strings.Join(vals, " | ") + " |\n")
	}
	b.addParagraph(strings.TrimSpace(md.String()))
}

// ---------------------------------------------------------------------------
// S7 纯 Go PDF 页级提取与扫描页分流（ocr_needed_pages）
// ---------------------------------------------------------------------------

var (
	rePDFObj     = regexp.MustCompile(`(?s)(\d+)\s+\d+\s+obj\b(.*?)\bendobj`)
	rePDFStream  = regexp.MustCompile(`(?s)<<(.*?)>>\s*stream\r?\n(.*?)\r?\nendstream`)
	rePDFPageRef = regexp.MustCompile(`/Type\s*/Page\b`)
	rePDFKids    = regexp.MustCompile(`/Kids\s*\[([^\]]+)\]`)
	rePDFContent = regexp.MustCompile(`/Contents\s*(?:\[([^\]]+)\]|(\d+)\s+\d+\s+R)`)
	rePDFRef     = regexp.MustCompile(`(\d+)\s+\d+\s+R`)
	rePDFImage   = regexp.MustCompile(`/Subtype\s*/Image`)
	rePDFTextOp  = regexp.MustCompile(`\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[(.*?)\]\s*TJ`)
)

// CompilePDF 按页提取电子版 PDF 文字流并去跨页页眉页脚；扫描页自动写入 OcrPending.Pages。
func CompilePDF(raw []byte, opts Options) (*StructuredDocumentV1, error) {
	if !bytes.HasPrefix(raw, []byte("%PDF-")) {
		return nil, &GateError{Kind: "E_PARSE", Reason: "不是合法的 PDF 文件头"}
	}
	pages, hasImageGlobal := parsePDFPages(raw)
	if len(pages) == 0 {
		// 退化为整文件文本扫描：若无足够文本但含图像对象，整体转第 1 页 OCR
		rawSHA := clean.SHA256Hex(raw)
		var ocr *OcrPending
		modality := "digital_native"
		if hasImageGlobal {
			modality = "ocr_derived"
			ocr = &OcrPending{RawBlobSHA256: rawSHA, MimeType: "application/pdf", Pages: []int{1}}
		}
		return finalizeNonHTMLDoc(raw, "utf-8", defaultStr(filepath.Base(opts.URL), "PDF 文档"), "[PDF 页面需离线 OCR 或无可见文字层]", nil, nil, nil, nil, nil, modality, ocr, opts), nil
	}

	// 跨页高频首尾行去页眉页脚
	lineFreq := map[string]int{}
	for _, p := range pages {
		seen := map[string]bool{}
		for _, ln := range p.lines {
			t := strings.TrimSpace(ln)
			if t != "" && !seen[t] {
				lineFreq[t]++
				seen[t] = true
			}
		}
	}

	var b strings.Builder
	var ocrPages []int
	nativePages := 0
	for i, p := range pages {
		pageNo := i + 1
		var kept []string
		charCount := 0
		for _, ln := range p.lines {
			t := strings.TrimSpace(ln)
			if t == "" {
				continue
			}
			if len(pages) >= 3 && lineFreq[t] >= len(pages)-1 && utf8.RuneCountInString(t) < 60 {
				continue // 高频跨页页眉/页脚/水印
			}
			kept = append(kept, t)
			charCount += utf8.RuneCountInString(t)
		}
		if charCount >= 30 {
			nativePages++
			if b.Len() > 0 {
				b.WriteString("\n\n")
			}
			b.WriteString(fmt.Sprintf("[p.%d]\n%s", pageNo, strings.Join(kept, "\n")))
		} else if p.hasImage || hasImageGlobal {
			ocrPages = append(ocrPages, pageNo)
		}
	}

	modality := "digital_native"
	var ocr *OcrPending
	if len(ocrPages) > 0 {
		if nativePages > 0 {
			modality = "hybrid_pdf"
		} else {
			modality = "ocr_derived"
		}
		ocr = &OcrPending{
			RawBlobSHA256: clean.SHA256Hex(raw),
			MimeType:      "application/pdf",
			Pages:         ocrPages,
		}
	}
	md := redactSecrets(b.String())
	if md == "" && len(ocrPages) > 0 {
		md = fmt.Sprintf("[扫描版 PDF，共 %d 页待离线 OCR 识别]", len(ocrPages))
	}
	outline := []OutlineSection{{
		SectionID: "sec-1",
		Level:     1,
		Heading:   "PDF 全文",
		StartLine: 1,
		EndLine:   len(strings.Split(md, "\n")),
		CharCount: utf8.RuneCountInString(md),
		TableIDs:  []string{},
		PageRange: &[2]int{1, len(pages)},
	}}
	title := defaultStr(filepath.Base(strings.Split(defaultStr(opts.FinalURL, opts.URL), "?")[0]), "PDF 文档")
	return finalizeNonHTMLDoc(raw, "utf-8", title, md, outline, nil, nil, nil, nil, modality, ocr, opts), nil
}

type pdfPage struct {
	lines    []string
	hasImage bool
}

func parsePDFPages(raw []byte) ([]pdfPage, bool) {
	objs := map[int]string{}
	hasImgGlobal := rePDFImage.Match(raw)
	for _, m := range rePDFObj.FindAllSubmatch(raw, -1) {
		id, _ := strconv.Atoi(string(m[1]))
		objs[id] = string(m[2])
	}

	// 按对象号升序收集所有 /Type /Page（非 /Pages）
	type pageEntry struct {
		id   int
		body string
	}
	var entries []pageEntry
	for id, body := range objs {
		if rePDFPageRef.MatchString(body) && !strings.Contains(body, "/Type /Pages") {
			entries = append(entries, pageEntry{id: id, body: body})
		}
	}
	// 保序按 obj id 排序（或沿 /Kids）
	if len(entries) > 1 {
		for i := 0; i < len(entries); i++ {
			for j := i + 1; j < len(entries); j++ {
				if entries[j].id < entries[i].id {
					entries[i], entries[j] = entries[j], entries[i]
				}
			}
		}
	}

	pages := make([]pdfPage, 0, len(entries))
	for _, e := range entries {
		var contentIDs []int
		if cm := rePDFContent.FindStringSubmatch(e.body); len(cm) > 0 {
			if cm[2] != "" {
				cid, _ := strconv.Atoi(cm[2])
				contentIDs = append(contentIDs, cid)
			} else if cm[1] != "" {
				for _, rm := range rePDFRef.FindAllStringSubmatch(cm[1], -1) {
					cid, _ := strconv.Atoi(rm[1])
					contentIDs = append(contentIDs, cid)
				}
			}
		}
		var lines []string
		for _, cid := range contentIDs {
			streamData := decodePDFStream(objs[cid])
			lines = append(lines, extractPDFTextLines(streamData)...)
		}
		hasImg := rePDFImage.MatchString(e.body) || hasImgGlobal && len(lines) == 0
		pages = append(pages, pdfPage{lines: lines, hasImage: hasImg})
	}
	return pages, hasImgGlobal
}

func decodePDFStream(objBody string) string {
	sm := rePDFStream.FindStringSubmatch(objBody)
	if len(sm) < 3 {
		return objBody
	}
	dict := sm[1]
	data := []byte(sm[2])
	if strings.Contains(dict, "/FlateDecode") {
		r, err := zlib.NewReader(bytes.NewReader(data))
		if err == nil {
			defer r.Close()
			if out, err2 := io.ReadAll(io.LimitReader(r, 8<<20)); err2 == nil {
				return string(out)
			}
		}
	}
	return string(data)
}

func extractPDFTextLines(stream string) []string {
	var lines []string
	for _, m := range rePDFTextOp.FindAllStringSubmatch(stream, -1) {
		if m[1] != "" {
			if s := unescapePDFText(m[1]); s != "" {
				lines = append(lines, s)
			}
		} else if m[2] != "" {
			var parts strings.Builder
			for _, sub := range regexp.MustCompile(`\(([^()\\]*(?:\\.[^()\\]*)*)\)`).FindAllStringSubmatch(m[2], -1) {
				parts.WriteString(unescapePDFText(sub[1]))
			}
			if s := strings.TrimSpace(parts.String()); s != "" {
				lines = append(lines, s)
			}
		}
	}
	return lines
}

func unescapePDFText(s string) string {
	r := strings.NewReplacer(`\(`, `(`, `\)`, `)`, `\\`, `\`, `\n`, "\n", `\r`, "")
	return strings.TrimSpace(r.Replace(s))
}

// ---------------------------------------------------------------------------
// S7 JSON / RSS / 纯文本归一
// ---------------------------------------------------------------------------

func CompileJSONDocument(raw []byte, opts Options) (*StructuredDocumentV1, error) {
	text, enc, err := clean.DecodeTextWithEncoding(raw)
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "JSON 解码失败: " + err.Error()}
	}
	var parsed any
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "非法 JSON: " + err.Error()}
	}
	pretty, _ := json.MarshalIndent(parsed, "", "  ")
	md := "```json\n" + redactSecrets(string(pretty)) + "\n```"
	return finalizeNonHTMLDoc(raw, enc, defaultStr(opts.URL, "JSON 数据"), md, nil, nil, nil, nil, nil, "digital_native", nil, opts), nil
}

func CompileRSSDocument(raw []byte, opts Options) (*StructuredDocumentV1, error) {
	docs, err := parse.ParseRSS(raw, defaultStr(opts.SourceID, "rss"), 50)
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "RSS/XML 解析失败: " + err.Error()}
	}
	var md strings.Builder
	var links []DocLink
	var latestPub *string
	for i, d := range docs {
		if i > 0 {
			md.WriteString("\n\n")
		}
		md.WriteString(fmt.Sprintf("## %s\n\n%s", d.Title, d.Body))
		if d.URL != nil {
			ref := fmt.Sprintf("L%d", len(links)+1)
			links = append(links, DocLink{RefID: ref, URL: *d.URL, AnchorText: d.Title, Kind: "same_site"})
			md.WriteString(fmt.Sprintf("\n\n[%s][%s]", d.Title, ref))
		}
		if d.PublishTime != nil && (latestPub == nil || *d.PublishTime > *latestPub) {
			p := *d.PublishTime
			latestPub = &p
		}
	}
	return finalizeNonHTMLDoc(raw, "utf-8", defaultStr(opts.SourceID, "RSS 订阅"), redactSecrets(md.String()), nil, nil, links, latestPub, nil, "digital_native", nil, opts), nil
}

func CompilePlainText(raw []byte, opts Options) (*StructuredDocumentV1, error) {
	text, enc, err := clean.DecodeTextWithEncoding(raw)
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "文本解码失败: " + err.Error()}
	}
	text = sanitizeControlChars(text)
	if r := replacementRatio(text); r > 0.02 {
		return nil, &GateError{Kind: "E_PARSE", Reason: fmt.Sprintf("文本乱码率 %.2f%% 超过 2%% 门禁阈值", r*100)}
	}
	md := redactSecrets(strings.TrimSpace(text))
	return finalizeNonHTMLDoc(raw, enc, defaultStr(filepath.Base(opts.URL), "文本文档"), md, nil, nil, nil, nil, nil, "digital_native", nil, opts), nil
}

func finalizeNonHTMLDoc(
	raw []byte,
	encoding, title, mdBody string,
	outline []OutlineSection,
	tables []DocTable,
	links []DocLink,
	publishTime, updatedTime *string,
	modality string,
	ocrPending *OcrPending,
	opts Options,
) *StructuredDocumentV1 {
	if outline == nil {
		outline = []OutlineSection{}
	}
	if tables == nil {
		tables = []DocTable{}
	}
	if links == nil {
		links = []DocLink{}
	}
	rawSHA := clean.SHA256Hex(raw)
	canonical := defaultStr(opts.FinalURL, opts.URL)
	if canonical == "" {
		// 本地上传没有 URL：用稳定的 upload://<source>/<rawSHA> 作为身份，
		// 同一文件重复发送可命中 L1 去重，不会因时间戳不同产生多版本文档。
		canonical = "upload://" + defaultStr(opts.SourceID, "user_attachment") + "/" + rawSHA
	}
	contentHash := clean.ContentHash(title, mdBody)
	pitGrade := "unverified_publish_time"
	availableAt := opts.FetchedAt
	rule := defaultStr(opts.ReleaseRule, "unverified_publish_time: fallback available_at=fetched_at")
	if publishTime != nil && *publishTime != "" {
		pitGrade = "strict"
		availableAt = *publishTime
		rule = defaultStr(opts.ReleaseRule, "document:publish_time")
	}
	docKey := canonical + "|" + contentHash
	if publishTime != nil {
		docKey = canonical + "|" + *publishTime
	}
	return &StructuredDocumentV1{
		SchemaVersion:   "structured_doc.v1",
		DocID:           "doc_" + clean.SHA256String(docKey)[:16],
		SnapID:          defaultStr(opts.SnapID, "snap_"+clean.SHA256String(canonical + "|" + opts.FetchedAt)[:16]),
		SourceID:        defaultStr(opts.SourceID, "ad_hoc_osint"),
		Category:        defaultStr(opts.Category, "osint_general"),
		Domain:          defaultStr(opts.Domain, "osint"),
		CanonicalURL:    canonical,
		FinalURL:        canonical,
		Title:           title,
		PublishTime:     publishTime,
		UpdatedTime:     updatedTime,
		FetchedAt:       opts.FetchedAt,
		AvailableAt:     availableAt,
		ReleaseTimeRule: rule,
		PitGrade:        pitGrade,
		ModalityOrigin:  modality,
		OcrPending:      ocrPending,
		SummaryLead:     buildSummaryLead(mdBody, ""),
		Outline:         outline,
		MarkdownBody:    mdBody,
		Tables:          tables,
		Links:           links,
		Provenance: DocProvenance{
			FetchMode:   defaultStr(opts.FetchMode, "static"),
			HTTPStatus:  opts.HTTPStatus,
			RawSHA256:   rawSHA,
			ContentHash: contentHash,
			Encoding:    encoding,
			Untrusted:   true,
		},
		Quality: DocQuality{
			CharCount:            utf8.RuneCountInString(mdBody),
			TableCount:           len(tables),
			LinkDensity:          0,
			ReplacementCharRatio: replacementRatio(mdBody),
		},
	}
}
