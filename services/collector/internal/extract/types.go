// Package extract 实现面向 AI 阅读的 8 阶段确定性多模态文档预处理器（crawler-architecture.md §4）。
//
// 职责：把 HTML、SSR 状态、RSS/JSON Feed、DOCX、电子版 PDF 与 CDP XHR JSON 编译为
// 强溯源、防未来泄漏（PIT）、章节/表格可切片的 StructuredDocumentV1。
// 不依赖 CGO，不调用 LLM，不直接写业务库。
package extract

// StructuredDocumentV1 对应 crawler-architecture.md §4.4 标准契约。
type StructuredDocumentV1 struct {
	SchemaVersion   string           `json:"schema_version"`
	DocID           string           `json:"doc_id"`
	SnapID          string           `json:"snap_id"`
	SourceID        string           `json:"source_id"`
	Category        string           `json:"category"` // policy_doc | media_tone | osint_general
	Domain          string           `json:"domain"`
	CanonicalURL    string           `json:"canonical_url"`
	FinalURL        string           `json:"final_url"`
	Title           string           `json:"title"`
	PublishTime     *string          `json:"publish_time"`
	UpdatedTime     *string          `json:"updated_time"`
	FetchedAt       string           `json:"fetched_at"`
	AvailableAt     string           `json:"available_at"`
	ReleaseTimeRule string           `json:"release_time_rule"`
	PitGrade        string           `json:"pit_grade"`       // strict | derived | unverified_publish_time
	ModalityOrigin  string           `json:"modality_origin"` // digital_native | hybrid_pdf | ocr_derived | transcript
	OcrPending      *OcrPending      `json:"ocr_pending,omitempty"`
	SummaryLead     string           `json:"summary_lead"`
	Outline         []OutlineSection `json:"outline"`
	MarkdownBody    string           `json:"markdown_body"`
	Tables          []DocTable       `json:"tables"`
	Links           []DocLink        `json:"links"`
	Provenance      DocProvenance    `json:"provenance"`
	Quality         DocQuality       `json:"quality"`
}

// OcrPending 标记需 Rust 本地离线 ONNX OCR 处理的页面或图片。
type OcrPending struct {
	RawBlobSHA256 string `json:"raw_blob_sha256"`
	MimeType      string `json:"mime_type"` // application/pdf | image/png | image/jpeg | image/webp
	Pages         []int  `json:"pages,omitempty"`
}

// OutlineSection 文档章节大纲节点。
type OutlineSection struct {
	SectionID string   `json:"section_id"`
	Level     int      `json:"level"`
	Heading   string   `json:"heading"`
	StartLine int      `json:"start_line"`
	EndLine   int      `json:"end_line"`
	CharCount int      `json:"char_count"`
	TableIDs  []string `json:"table_ids"`
	PageRange *[2]int  `json:"page_range,omitempty"`
}

// DocTable 强类型二维展开表格。
type DocTable struct {
	TableID        string          `json:"table_id"`
	SectionID      string          `json:"section_id"`
	Caption        string          `json:"caption"`
	UnitHint       *string         `json:"unit_hint"`
	ModalityOrigin string          `json:"modality_origin"` // digital_native | ocr_derived
	OcrConfidence  *float64        `json:"ocr_confidence,omitempty"`
	Headers        []string        `json:"headers"`
	ColumnTypes    []string        `json:"column_types"` // date | number | text
	Rows           [][]TableCell `json:"rows"`
	Footnotes      []string        `json:"footnotes"`
}

// TableCell 保留原始字符串与确定性解析数值。
type TableCell struct {
	Raw string   `json:"raw"`
	Num *float64 `json:"num,omitempty"`
}

// DocLink 引用式链接字典条目。
type DocLink struct {
	RefID      string  `json:"ref_id"`
	URL        string  `json:"url"`
	AnchorText string  `json:"anchor_text"`
	Kind       string  `json:"kind"` // external | same_site | attachment
	MimeHint   *string `json:"mime_hint,omitempty"`
}

// DocProvenance 不可信来源溯源元数据。
type DocProvenance struct {
	FetchMode   string `json:"fetch_mode"` // static | ssr_state | session_fetch | browser_dom | inbox_file
	HTTPStatus  *int   `json:"http_status"`
	RawSHA256   string `json:"raw_sha256"`
	ContentHash string `json:"content_hash"`
	Encoding    string `json:"encoding"`
	Untrusted   bool   `json:"untrusted"`
}

// DocQuality 预处理质量统计。
type DocQuality struct {
	CharCount            int      `json:"char_count"`
	TableCount           int      `json:"table_count"`
	LinkDensity          float64  `json:"link_density"`
	ReplacementCharRatio float64  `json:"replacement_char_ratio"`
	OcrConfidence        *float64 `json:"ocr_confidence,omitempty"`
}

// TableMeta 精简表格元信息（用于 crawl.fetch/transform 返回）。
type TableMeta struct {
	TableID        string   `json:"table_id"`
	Caption        string   `json:"caption"`
	UnitHint       *string  `json:"unit_hint"`
	Headers        []string `json:"headers"`
	RowCount       int      `json:"row_count"`
	ModalityOrigin string   `json:"modality_origin"`
}

// Options 提取上下文参数。
type Options struct {
	URL         string
	FinalURL    string
	SourceID    string
	Category    string
	Domain      string
	FetchMode   string
	HTTPStatus  *int
	FetchedAt   string
	TZOffset    string
	SnapID      string
	ReleaseRule string
}

// GateError 表示确定性质量或合规门禁拦截。
type GateError struct {
	Kind   string // E_PARSE | E_SOURCE_UNAVAILABLE
	Reason string
}

func (e *GateError) Error() string { return e.Reason }

// ProbeStatus 描述 L1 抓取状态判断结果。
type ProbeStatus struct {
	Status string // ok | need_render | need_login | restricted
	Reason string
}
