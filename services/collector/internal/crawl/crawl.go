// Package crawl 实现 L1 抓取编排（crawl.fetch / crawl.transform / crawl.batch），
// 衔接 fetch、extract、spool 与 Rust UDS 客户端。
package crawl

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"

	"cbr-maw/services/collector/internal/clean"
	"cbr-maw/services/collector/internal/extract"
	"cbr-maw/services/collector/internal/fetch"
	"cbr-maw/services/collector/internal/parse"
	"cbr-maw/services/collector/internal/rpc"
	"cbr-maw/services/collector/internal/sources"
	"cbr-maw/services/collector/internal/spool"
	"cbr-maw/services/collector/internal/uds"
)

// FetchParams 对应 crawl.fetch 请求参数。
type FetchParams struct {
	URL               string `json:"url"`
	SourceID          string `json:"source_id"`
	Category          string `json:"category"`
	Domain            string `json:"domain"`
	ETag              string `json:"etag"`
	LastModified      string `json:"last_modified"`
	FollowAttachments bool   `json:"follow_attachments"`
	RetentionTier     string `json:"retention_tier"`
	Sink              string `json:"sink"` // rust_uds | spool_only
	IdempotencyKey    string `json:"idempotency_key"`
}

// TransformParams 对应 crawl.transform 请求参数。
type TransformParams struct {
	InputKind      string `json:"input_kind"` // browser_capture | local_file
	URL            string `json:"url"`
	RawPath        string `json:"raw_path"`
	XHRJsonPath    string `json:"xhr_json_path"`
	FetchedAt      string `json:"fetched_at"`
	SourceID       string `json:"source_id"`
	Category       string `json:"category"`
	Domain         string `json:"domain"`
	RetentionTier  string `json:"retention_tier"`
	Sink           string `json:"sink"`
	IdempotencyKey string `json:"idempotency_key"`
}

// BatchParams 对应 crawl.batch 请求参数。
type BatchParams struct {
	JobID         string   `json:"job_id"`
	SourceIDs     []string `json:"source_ids"`
	SeedURLs      []string `json:"seed_urls"`
	Discovery     string   `json:"discovery"` // ledger | sitemap | feed | css_links | none
	AllowPrefixes []string `json:"allow_prefixes"`
	MaxPages      int      `json:"max_pages"`
	MaxDepth      int      `json:"max_depth"`
	RetentionTier string   `json:"retention_tier"`
	Sink          string   `json:"sink"`
}

// AttachmentResult 返回信封中的附件摘要。
type AttachmentResult struct {
	RefID      string `json:"ref_id"`
	URL        string `json:"url"`
	AnchorText string `json:"anchor_text"`
	ChildDocID string `json:"child_doc_id,omitempty"`
}

// FetchResult 对应 crawl.fetch 与 crawl.transform 的同构返回体。
type FetchResult struct {
	Status         string                   `json:"status"` // ok | not_modified | need_render | need_login
	DocID          string                   `json:"doc_id,omitempty"`
	SnapID         string                   `json:"snap_id,omitempty"`
	CanonicalURL   string                   `json:"canonical_url,omitempty"`
	FinalURL       string                   `json:"final_url"`
	HTTPStatus     *int                     `json:"http_status,omitempty"`
	ETag           *string                  `json:"etag,omitempty"`
	LastModified   *string                  `json:"last_modified,omitempty"`
	Title          string                   `json:"title,omitempty"`
	PublishTime    *string                  `json:"publish_time,omitempty"`
	AvailableAt    string                   `json:"available_at,omitempty"`
	PitGrade       string                   `json:"pit_grade,omitempty"`
	ModalityOrigin string                   `json:"modality_origin,omitempty"`
	SummaryLead    string                   `json:"summary_lead,omitempty"`
	Outline        []extract.OutlineSection `json:"outline,omitempty"`
	TablesMeta     []extract.TableMeta      `json:"tables_meta,omitempty"`
	Attachments    []AttachmentResult       `json:"attachments,omitempty"`
	SpoolPath      string                   `json:"spool_path,omitempty"`
	BundleSHA256   string                   `json:"bundle_sha256,omitempty"`
	RustReceipt    map[string]any           `json:"rust_receipt,omitempty"`
	Reason         string                   `json:"reason,omitempty"`
}

// BatchResult 对应 crawl.batch 返回体。
type BatchResult struct {
	JobID                 string           `json:"job_id"`
	Status                string           `json:"status"` // ok | partial | failed
	Fetched               int              `json:"fetched"`
	NotModified           int              `json:"not_modified"`
	IngestedDocs          int              `json:"ingested_docs"`
	DedupSkipped          int              `json:"dedup_skipped"`
	NeedRenderURLs        []string         `json:"need_render_urls"`
	Rejected              []map[string]any `json:"rejected"`
	MediatoneDatesUpdated []string         `json:"mediatone_dates_updated"`
}

// Engine 封装抓取、编译、Spool 与可选 UDS 投递。
type Engine struct {
	HTTP     *fetch.Client
	Ledger   *sources.Ledger
	UDS      *uds.Client
	DataHome string
}

// allowLoopback 与取数器的 SSRF 开关保持单一真源，避免运行期并发改字段。
func (e *Engine) allowLoopback() bool {
	return e.HTTP != nil && !e.HTTP.BlockPrivateIP
}

// 幂等键会直接作为 Spool 子目录名，只允许单段安全文件名，防止路径穿越。
var idempotencyKeyPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

func validateIdempotencyKey(key string) *rpc.Error {
	if !idempotencyKeyPattern.MatchString(key) || strings.Contains(key, "..") {
		return rpc.ErrInvalidParams(
			"idempotency_key 只能包含字母、数字、下划线、短横线与点，且不能包含路径分隔或 ..",
			"idempotency_key")
	}
	return nil
}

// Fetch 执行单个 URL 的 L1 抓取 + 8 阶段预处理 + 原子 Spool + 可选 UDS 入库。
func (e *Engine) Fetch(ctx context.Context, p FetchParams) (*FetchResult, *rpc.Error) {
	if _, err := fetch.ValidateExternalURL(p.URL, e.allowLoopback()); err != nil {
		return nil, rpc.NewError(rpc.CodePermissionDenied, "禁止抓取该 URL", "E_PERMISSION_DENIED", false, map[string]any{
			"reason": err.Error(),
		})
	}
	if p.SourceID == "" {
		p.SourceID = "ad_hoc_osint"
	}
	if p.Category == "" {
		p.Category = "osint_general"
	}
	if p.Domain == "" {
		p.Domain = "osint"
	}
	if p.RetentionTier == "" {
		p.RetentionTier = "ephemeral_snap"
	}
	if p.Sink == "" {
		p.Sink = "spool_only"
	}
	if p.IdempotencyKey == "" {
		p.IdempotencyKey = "fetch_" + clean.SHA256String(p.URL + "|" + time.Now().UTC().Format(time.RFC3339Nano))[:12]
	}
	if rpcErr := validateIdempotencyKey(p.IdempotencyKey); rpcErr != nil {
		return nil, rpcErr
	}

	// 若台账中该源为 t4NotAllowed，立即中止
	var tzOffset string
	var customHeaders map[string]string
	if e.Ledger != nil {
		if src, ok := e.Ledger.Get(p.SourceID); ok {
			if src.Tier == "t4NotAllowed" {
				return nil, rpc.NewError(rpc.CodeSourceUnavailable, "来源分级禁止采集", "E_SOURCE_UNAVAILABLE", false, map[string]any{
					"reason":    "该来源在台账中标记为 t4NotAllowed，严禁抓取",
					"source_id": src.ID,
				})
			}
			tzOffset = src.TZOffset
			if hm, ok2 := src.Params["headers"].(map[string]any); ok2 {
				customHeaders = map[string]string{}
				for k, v := range hm {
					customHeaders[k] = fmt.Sprint(v)
				}
			}
		}
	}

	headers := map[string]string{}
	for k, v := range customHeaders {
		headers[k] = v
	}
	if p.ETag != "" {
		headers["If-None-Match"] = p.ETag
	}
	if p.LastModified != "" {
		headers["If-Modified-Since"] = p.LastModified
	}

	resp, err := e.HTTP.Get(ctx, p.URL, nil, headers)
	if err != nil {
		if rl, ok := err.(*fetch.ErrRateLimited); ok {
			return nil, rpc.NewError(rpc.CodeRateLimited, "上游限流", "E_RATE_LIMITED", true, map[string]any{
				"reason":              rl.Error(),
				"retry_after_seconds": rl.RetryAfter,
				"source_id":           p.SourceID,
			})
		}
		return nil, rpc.NewError(rpc.CodeSourceUnavailable, "抓取失败", "E_SOURCE_UNAVAILABLE", true, map[string]any{
			"reason":    err.Error(),
			"source_id": p.SourceID,
		})
	}

	if resp.StatusCode == http.StatusNotModified {
		return &FetchResult{
			Status:     "not_modified",
			FinalURL:   resp.URL,
			HTTPStatus: &resp.StatusCode,
		}, nil
	}

	contentType := ""
	if resp.Header != nil {
		contentType = resp.Header.Get("Content-Type")
	}
	// 非二进制附件先走页面门禁检测
	if !strings.Contains(strings.ToLower(contentType), "pdf") && !strings.Contains(strings.ToLower(contentType), "wordprocessingml") && !strings.Contains(strings.ToLower(contentType), "image/") {
		gate := extract.DetectPageGate(resp.StatusCode, resp.Header, resp.Body, resp.URL)
		switch gate.Status {
		case "restricted":
			return nil, rpc.NewError(rpc.CodeSourceUnavailable, "来源受反爬或门禁限制", "E_SOURCE_UNAVAILABLE", false, map[string]any{
				"reason":    gate.Reason,
				"source_id": p.SourceID,
			})
		case "need_login":
			return &FetchResult{
				Status:     "need_login",
				FinalURL:   resp.URL,
				HTTPStatus: &resp.StatusCode,
				Reason:     gate.Reason,
			}, nil
		case "need_render":
			return &FetchResult{
				Status:     "need_render",
				FinalURL:   resp.URL,
				HTTPStatus: &resp.StatusCode,
				Reason:     gate.Reason,
			}, nil
		}
	}

	httpCode := resp.StatusCode
	doc, extErr := extract.CompileByContentType(resp.Body, contentType, "", nil, extract.Options{
		URL:        p.URL,
		FinalURL:   resp.URL,
		SourceID:   p.SourceID,
		Category:   p.Category,
		Domain:     p.Domain,
		FetchMode:  "static",
		HTTPStatus: &httpCode,
		FetchedAt:  resp.FetchedAt.UTC().Format(time.RFC3339),
		TZOffset:   tzOffset,
	})
	if extErr != nil {
		return nil, mapExtractError(extErr, p.SourceID)
	}

	records := []spool.BundleRecord{{RecordKind: "structured_doc", Doc: doc}}
	batchDir := filepath.Join(e.DataHome, "spool", p.IdempotencyKey)
	if _, err := spool.WriteBlob(batchDir, doc.Provenance.RawSHA256, resp.Body); err != nil {
		return nil, rpc.NewError(rpc.CodeInternal, "写入 Spool blob 失败", "E_INTERNAL", true, map[string]any{"reason": err.Error()})
	}

	// 可选跟进同页挂载的 .pdf / .docx 附件（仅取前 5 个防失控）
	attachments := make([]AttachmentResult, 0)
	for _, lk := range doc.Links {
		if lk.Kind != "attachment" {
			continue
		}
		att := AttachmentResult{RefID: lk.RefID, URL: lk.URL, AnchorText: lk.AnchorText}
		if p.FollowAttachments && len(attachments) < 5 {
			if childDoc, childRaw := e.fetchAttachment(ctx, lk.URL, p); childDoc != nil {
				att.ChildDocID = childDoc.DocID
				_, _ = spool.WriteBlob(batchDir, childDoc.Provenance.RawSHA256, childRaw)
				records = append(records, spool.BundleRecord{RecordKind: "structured_doc", Doc: childDoc})
			}
		}
		attachments = append(attachments, att)
	}

	res, rpcErr := e.finalizeBatch(p.Sink, p.RetentionTier, p.IdempotencyKey, batchDir, records)
	if rpcErr != nil {
		return nil, rpcErr
	}
	res.HTTPStatus = &httpCode
	res.Attachments = attachments
	if resp.Header != nil {
		if et := strings.TrimSpace(resp.Header.Get("ETag")); et != "" {
			res.ETag = &et
		}
		if lm := strings.TrimSpace(resp.Header.Get("Last-Modified")); lm != "" {
			res.LastModified = &lm
		}
	}
	return res, nil
}

// Transform 对安全域 B 捕获的 HTML+XHR 或本地多模态文件运行同一套 8 阶段编译。
func (e *Engine) Transform(ctx context.Context, p TransformParams) (*FetchResult, *rpc.Error) {
	_ = ctx
	raw, err := os.ReadFile(p.RawPath)
	if err != nil {
		return nil, rpc.NewError(rpc.CodeInvalidParams, "读取 raw_path 失败", "E_INVALID_PARAMS", false, map[string]any{
			"reason": err.Error(),
			"field":  "raw_path",
		})
	}
	var xhr []byte
	if p.XHRJsonPath != "" {
		if b, err2 := os.ReadFile(p.XHRJsonPath); err2 == nil {
			xhr = b
		}
	}
	if p.SourceID == "" {
		p.SourceID = "ad_hoc_osint"
	}
	if p.Category == "" {
		p.Category = "osint_general"
	}
	if p.Domain == "" {
		p.Domain = "osint"
	}
	if p.RetentionTier == "" {
		p.RetentionTier = "ephemeral_snap"
	}
	if p.Sink == "" {
		p.Sink = "spool_only"
	}
	if p.IdempotencyKey == "" {
		p.IdempotencyKey = "xform_" + clean.SHA256String(p.URL + "|" + p.FetchedAt)[:12]
	}
	if rpcErr := validateIdempotencyKey(p.IdempotencyKey); rpcErr != nil {
		return nil, rpcErr
	}

	fetchMode := "browser_dom"
	if p.InputKind == "local_file" {
		fetchMode = "inbox_file"
	}
	// 如果是浏览器捕获，也先过反爬门禁检测
	if p.InputKind == "browser_capture" {
		gate := extract.DetectPageGate(200, nil, raw, p.URL)
		if gate.Status == "restricted" {
			return nil, rpc.NewError(rpc.CodeSourceUnavailable, "页面命中反爬门禁", "E_SOURCE_UNAVAILABLE", false, map[string]any{
				"reason": gate.Reason,
			})
		}
		if gate.Status == "need_login" {
			return &FetchResult{Status: "need_login", FinalURL: p.URL, Reason: gate.Reason}, nil
		}
	}

	doc, extErr := extract.CompileByContentType(raw, "", p.RawPath, xhr, extract.Options{
		URL:       p.URL,
		FinalURL:  p.URL,
		SourceID:  p.SourceID,
		Category:  p.Category,
		Domain:    p.Domain,
		FetchMode: fetchMode,
		FetchedAt: p.FetchedAt,
	})
	if extErr != nil {
		return nil, mapExtractError(extErr, p.SourceID)
	}

	batchDir := filepath.Join(e.DataHome, "spool", p.IdempotencyKey)
	if _, err := spool.WriteBlob(batchDir, doc.Provenance.RawSHA256, raw); err != nil {
		return nil, rpc.NewError(rpc.CodeInternal, "写入 Spool blob 失败", "E_INTERNAL", true, map[string]any{"reason": err.Error()})
	}
	records := []spool.BundleRecord{{RecordKind: "structured_doc", Doc: doc}}
	return e.finalizeBatch(p.Sink, p.RetentionTier, p.IdempotencyKey, batchDir, records)
}

// Batch 对内置政策文档/MediaTone 源或指定种子 URL 运行受控增量巡检。
func (e *Engine) Batch(ctx context.Context, p BatchParams) (*BatchResult, *rpc.Error) {
	if p.MaxPages <= 0 {
		p.MaxPages = 200
	}
	if p.MaxPages > 500 {
		return nil, rpc.ErrInvalidParams("max_pages 不能超过硬上限 500", "max_pages")
	}
	if p.MaxDepth < 0 {
		p.MaxDepth = 1
	}
	if p.MaxDepth > 2 {
		return nil, rpc.ErrInvalidParams("max_depth 不能超过硬上限 2", "max_depth")
	}
	if p.RetentionTier == "" {
		p.RetentionTier = "permanent_corpus"
	}
	if p.Sink == "" {
		p.Sink = "spool_only"
	}

	out := &BatchResult{
		JobID:                 p.JobID,
		Status:                "ok",
		NeedRenderURLs:        []string{},
		Rejected:              []map[string]any{},
		MediatoneDatesUpdated: []string{},
	}

	type targetItem struct {
		url           string
		sourceID      string
		category      string
		domain        string
		retentionTier string
		allowPrefixes []string
		discovery     string
	}
	var targets []targetItem

	for _, sid := range p.SourceIDs {
		if e.Ledger == nil {
			continue
		}
		src, ok := e.Ledger.Get(sid)
		if !ok || !src.Enabled || src.Tier == "t4NotAllowed" {
			continue
		}
		u, _ := src.Params["url"].(string)
		if u == "" {
			continue
		}
		disc, _ := src.Params["discovery"].(string)
		if disc == "" {
			if src.Kind == "rss" || src.Kind == "json_feed" {
				disc = "feed"
			} else {
				disc = "css_links"
			}
		}
		var prefixes []string
		if rawPre, ok := src.Params["allow_prefixes"].([]any); ok {
			for _, x := range rawPre {
				prefixes = append(prefixes, fmt.Sprint(x))
			}
		}
		tier := src.RetentionTier
		if tier == "" {
			tier = p.RetentionTier
		}
		targets = append(targets, targetItem{
			url:           u,
			sourceID:      src.ID,
			category:      src.Category,
			domain:        src.Domain,
			retentionTier: tier,
			allowPrefixes: prefixes,
			discovery:     disc,
		})
	}
	for _, su := range p.SeedURLs {
		targets = append(targets, targetItem{
			url:           su,
			sourceID:      "ad_hoc_batch",
			category:      "osint_general",
			domain:        "osint",
			retentionTier: p.RetentionTier,
			allowPrefixes: p.AllowPrefixes,
			discovery:     p.Discovery,
		})
	}

	remaining := p.MaxPages
	dateSeen := map[string]bool{}
	for _, tgt := range targets {
		if remaining <= 0 {
			break
		}
		// 查水位（若 UDS 可用）
		wmMap := map[string]uds.Watermark{}
		if e.UDS != nil {
			if wms, err := e.UDS.Watermarks(tgt.sourceID, nil); err == nil {
				for _, w := range wms {
					wmMap[w.CanonicalURL] = w
				}
			}
		}

		// 发现待抓文章 URL
		candidateURLs := e.discoverURLs(ctx, tgt.url, tgt.discovery, tgt.allowPrefixes, remaining)
		if len(candidateURLs) == 0 && (tgt.discovery == "none" || tgt.discovery == "") {
			candidateURLs = []string{tgt.url}
		}

		for _, u := range candidateURLs {
			if remaining <= 0 {
				break
			}
			remaining--
			wm := wmMap[u]
			etag := ""
			if wm.ETag != nil {
				etag = *wm.ETag
			}
			lm := ""
			if wm.LastModified != nil {
				lm = *wm.LastModified
			}
			res, rpcErr := e.Fetch(ctx, FetchParams{
				URL:            u,
				SourceID:       tgt.sourceID,
				Category:       tgt.category,
				Domain:         tgt.domain,
				ETag:           etag,
				LastModified:   lm,
				RetentionTier:  tgt.retentionTier,
				Sink:           p.Sink,
				IdempotencyKey: fmt.Sprintf("%s_%s", p.JobID, clean.SHA256String(u)[:10]),
			})
			if rpcErr != nil {
				out.Rejected = append(out.Rejected, map[string]any{
					"url":    u,
					"kind":   rpcErr.Kind(),
					"reason": rpcErr.Message,
				})
				continue
			}
			switch res.Status {
			case "not_modified":
				out.NotModified++
			case "need_render":
				out.NeedRenderURLs = append(out.NeedRenderURLs, u)
			case "ok":
				out.Fetched++
				if res.RustReceipt != nil {
					if accepted, ok := res.RustReceipt["accepted_docs"].([]any); ok {
						for _, item := range accepted {
							if m, ok2 := item.(map[string]any); ok2 && m["dedup_action"] == "exact_noop" {
								out.DedupSkipped++
							} else {
								out.IngestedDocs++
							}
						}
					}
					if dates, ok := res.RustReceipt["mediatone_dates_updated"].([]any); ok {
						for _, d := range dates {
							ds := fmt.Sprint(d)
							if !dateSeen[ds] {
								dateSeen[ds] = true
								out.MediatoneDatesUpdated = append(out.MediatoneDatesUpdated, ds)
							}
						}
					}
				} else {
					out.IngestedDocs++
				}
			}
		}
	}

	if out.Fetched == 0 && out.NotModified == 0 && len(out.Rejected) > 0 {
		out.Status = "failed"
	} else if len(out.Rejected) > 0 {
		out.Status = "partial"
	}
	return out, nil
}

func (e *Engine) discoverURLs(ctx context.Context, listURL, mode string, prefixes []string, limit int) []string {
	if mode == "none" {
		return []string{listURL}
	}
	if _, err := fetch.ValidateExternalURL(listURL, e.allowLoopback()); err != nil {
		return nil
	}
	resp, err := e.HTTP.Get(ctx, listURL, nil, nil)
	if err != nil || resp.StatusCode != 200 {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	add := func(raw string) {
		if len(out) >= limit {
			return
		}
		if len(prefixes) > 0 {
			matched := false
			for _, pre := range prefixes {
				if strings.HasPrefix(raw, pre) {
					matched = true
					break
				}
			}
			if !matched {
				return
			}
		}
		if !seen[raw] {
			seen[raw] = true
			out = append(out, raw)
		}
	}

	switch mode {
	case "feed":
		// 尝试 RSS/Atom
		if docs, err := parse.ParseRSS(resp.Body, "feed", limit); err == nil && len(docs) > 0 {
			for _, d := range docs {
				if d.URL != nil {
					add(*d.URL)
				}
			}
			return out
		}
		// 尝试通用 JSON Feed（items / data / list）
		var j any
		if json.Unmarshal(resp.Body, &j) == nil {
			collectFeedURLs(j, add)
		}
		if len(out) == 0 {
			out = append(out, listURL)
		}
		return out
	case "sitemap":
		var sm struct {
			URLs []struct {
				Loc string `xml:"loc"`
			} `xml:"url"`
		}
		if xml.Unmarshal(resp.Body, &sm) == nil {
			for _, item := range sm.URLs {
				add(strings.TrimSpace(item.Loc))
			}
		}
		return out
	default: // css_links / ledger
		base, _ := url.Parse(listURL)
		doc, err := html.Parse(strings.NewReader(string(resp.Body)))
		if err != nil {
			return nil
		}
		var walk func(*html.Node)
		walk = func(n *html.Node) {
			if n.Type == html.ElementNode && strings.EqualFold(n.Data, "a") {
				for _, a := range n.Attr {
					if strings.EqualFold(a.Key, "href") {
						if u, err := url.Parse(strings.TrimSpace(a.Val)); err == nil && base != nil {
							abs := base.ResolveReference(u).String()
							if strings.HasPrefix(abs, "http") && abs != listURL {
								add(abs)
							}
						}
					}
				}
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walk(c)
			}
		}
		walk(doc)
		return out
	}
}

func collectFeedURLs(node any, add func(string)) {
	switch x := node.(type) {
	case map[string]any:
		for k, v := range x {
			kl := strings.ToLower(k)
			if s, ok := v.(string); ok && (kl == "url" || kl == "link" || kl == "shareurl") && strings.HasPrefix(s, "http") {
				add(s)
			} else {
				collectFeedURLs(v, add)
			}
		}
	case []any:
		for _, item := range x {
			collectFeedURLs(item, add)
		}
	}
}

func (e *Engine) fetchAttachment(ctx context.Context, attURL string, parent FetchParams) (*extract.StructuredDocumentV1, []byte) {
	if _, err := fetch.ValidateExternalURL(attURL, e.allowLoopback()); err != nil {
		return nil, nil
	}
	resp, err := e.HTTP.Get(ctx, attURL, nil, nil)
	if err != nil || resp.StatusCode != 200 {
		return nil, nil
	}
	ct := ""
	if resp.Header != nil {
		ct = resp.Header.Get("Content-Type")
	}
	code := resp.StatusCode
	doc, err := extract.CompileByContentType(resp.Body, ct, attURL, nil, extract.Options{
		URL:        attURL,
		FinalURL:   resp.URL,
		SourceID:   parent.SourceID,
		Category:   parent.Category,
		Domain:     parent.Domain,
		FetchMode:  "static",
		HTTPStatus: &code,
		FetchedAt:  resp.FetchedAt.UTC().Format(time.RFC3339),
	})
	if err != nil {
		return nil, nil
	}
	return doc, resp.Body
}

func (e *Engine) finalizeBatch(sink, retentionTier, idempotencyKey, batchDir string, records []spool.BundleRecord) (*FetchResult, *rpc.Error) {
	batch, err := spool.WriteBundle(batchDir, "batch_001.bundle.ndjson", records)
	if err != nil {
		return nil, rpc.NewError(rpc.CodeInternal, "写入 Spool bundle 失败", "E_INTERNAL", true, map[string]any{"reason": err.Error()})
	}
	primary := records[0].Doc
	res := &FetchResult{
		Status:         "ok",
		DocID:          primary.DocID,
		SnapID:         primary.SnapID,
		CanonicalURL:   primary.CanonicalURL,
		FinalURL:       primary.FinalURL,
		Title:          primary.Title,
		PublishTime:    primary.PublishTime,
		AvailableAt:    primary.AvailableAt,
		PitGrade:       primary.PitGrade,
		ModalityOrigin: primary.ModalityOrigin,
		SummaryLead:    primary.SummaryLead,
		Outline:        primary.Outline,
		TablesMeta:     extract.ToTablesMeta(primary.Tables),
		SpoolPath:      batch.BundlePath,
		BundleSHA256:   batch.BundleSHA256,
	}

	if sink == "rust_uds" {
		if e.UDS == nil {
			return nil, rpc.NewError(rpc.CodeNotInitialized, "Rust UDS 通道未启用", "E_NOT_INITIALIZED", false, map[string]any{
				"reason": "initialize 未配置 rust_uds_path 与 ipc_auth_token，无法直投 Rust",
			})
		}
		receipt, err := e.UDS.DocIngest(batch.BundlePath, batch.BundleSHA256, batchDir, retentionTier, idempotencyKey, true)
		if err != nil {
			if rpcErr, ok := err.(*rpc.Error); ok {
				return nil, rpcErr
			}
			return nil, rpc.NewError(rpc.CodeInternal, "UDS 投递 Rust 失败", "E_INTERNAL", true, map[string]any{"reason": err.Error()})
		}
		wire, _ := json.Marshal(receipt)
		var m map[string]any
		_ = json.Unmarshal(wire, &m)
		res.RustReceipt = m
	}
	return res, nil
}

func mapExtractError(err error, sourceID string) *rpc.Error {
	if ge, ok := err.(*extract.GateError); ok {
		code := rpc.CodeParse
		if ge.Kind == "E_SOURCE_UNAVAILABLE" {
			code = rpc.CodeSourceUnavailable
		}
		return rpc.NewError(code, ge.Reason, ge.Kind, false, map[string]any{
			"reason":    ge.Reason,
			"source_id": sourceID,
		})
	}
	return rpc.NewError(rpc.CodeParse, err.Error(), "E_PARSE", false, map[string]any{
		"reason":    err.Error(),
		"source_id": sourceID,
	})
}
