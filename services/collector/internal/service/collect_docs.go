package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"cbr-maw/services/collector/internal/evidence"
	"cbr-maw/services/collector/internal/extract"
	"cbr-maw/services/collector/internal/fetch"
	"cbr-maw/services/collector/internal/output"
	"cbr-maw/services/collector/internal/parse"
	"cbr-maw/services/collector/internal/sources"
	"golang.org/x/net/html"
)

func (s *Service) writeJSONFeed(src *sources.Source, resp *fetch.Response, seriesIDs []string, dryRun bool, jobID, dataHome string) (*CollectResult, error) {
	rowsPath, _ := src.Params["rows_path"].(string)
	titleKey := strParam(src.Params, "title_field", "title")
	summaryKey := strParam(src.Params, "summary_field", "summary")
	dateKey := strParam(src.Params, "date_field", "publish_time")
	urlKey := strParam(src.Params, "url_field", "url")

	evidenceID := evidence.EvidenceID("collect.run", Version, evidence.SHA256String(src.ID+"|"+jobID))
	docs := []parse.Document{}
	seen := map[string]bool{}

	appendPage := func(body []byte, fetchedAt time.Time) error {
		var raw any
		if err := json.Unmarshal(body, &raw); err != nil {
			return fmt.Errorf("JSON Feed 解析失败: %w", err)
		}
		cur := raw
		if rowsPath != "" {
			for _, seg := range strings.Split(rowsPath, ".") {
				m, ok := cur.(map[string]any)
				if !ok {
					cur = nil
					break
				}
				cur = m[seg]
			}
		}
		arr, ok := cur.([]any)
		if !ok {
			return fmt.Errorf("JSON Feed 路径 %q 不是数组", rowsPath)
		}
		for _, item := range arr {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			title := strings.TrimSpace(fmt.Sprint(m[titleKey]))
			if title == "" || title == "<nil>" {
				continue
			}
			summary := strings.TrimSpace(fmt.Sprint(m[summaryKey]))
			if summary == "<nil>" {
				summary = ""
			}
			link := strings.TrimSpace(fmt.Sprint(m[urlKey]))
			if link == "<nil>" {
				link = ""
			}
			docID := evidence.SHA256String(src.ID + "|" + title + "|" + link)
			if seen[docID] {
				continue
			}
			seen[docID] = true
			pub := normalizeDocTime(m[dateKey], fetchedAt)
			docs = append(docs, parse.Document{
				DocID:       docID,
				Title:       title,
				Body:        summary,
				URL:         strPtr(link),
				PublishTime: strPtr(pub),
				Source:      sourceNameOf(src),
				EvidenceID:  evidenceID,
			})
		}
		return nil
	}

	if err := appendPage(resp.Body, resp.FetchedAt); err != nil {
		return nil, err
	}

	pageParam, _ := src.Params["page_param"].(string)
	maxPages := intParamOr(src.Params, "max_pages", 1)
	if pageParam != "" && maxPages > 1 {
		rawURL, _ := src.Params["url"].(string)
		headers := buildHeaders(src.Params)
		for page := 2; page <= maxPages; page++ {
			query := buildQuery(src.Params)
			query[pageParam] = []string{fmt.Sprintf("%d", page)}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			pageResp, err := s.client.Get(ctx, rawURL, query, headers)
			cancel()
			if err != nil || pageResp.StatusCode < 200 || pageResp.StatusCode >= 300 {
				break
			}
			prevLen := len(docs)
			if err := appendPage(pageResp.Body, pageResp.FetchedAt); err != nil || len(docs) == prevLen {
				break
			}
		}
	}
	return s.persistDocs(src, resp, seriesIDs, docs, dryRun, jobID, dataHome, evidenceID)
}

var noiseLinkRe = regexp.MustCompile(`(?i)(登录|注册|关于我们|版权|免责声明|隐私|联系我们|sitemap|login|register|privacy|terms|about|contact|javascript:)`)

func isNoiseDoc(title, link string) bool {
	if len([]rune(strings.TrimSpace(title))) < 10 {
		return true
	}
	return noiseLinkRe.MatchString(title) || noiseLinkRe.MatchString(link)
}

func (s *Service) writeHTMLList(src *sources.Source, resp *fetch.Response, seriesIDs []string, dryRun bool, jobID, dataHome string) (*CollectResult, error) {
	doc, err := html.Parse(bytes.NewReader(resp.Body))
	if err != nil {
		return nil, fmt.Errorf("HTML 解析失败: %w", err)
	}
	baseURL, _ := url.Parse(resp.URL)
	evidenceID := evidence.EvidenceID("collect.run", Version, evidence.SHA256String(src.ID+"|"+jobID))
	seen := map[string]bool{}
	type cand struct {
		title string
		url   string
	}
	cands := []cand{}

	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "a" {
			var href string
			for _, a := range n.Attr {
				if a.Key == "href" {
					href = strings.TrimSpace(a.Val)
					break
				}
			}
			title := strings.TrimSpace(extractNodeText(n))
			if href != "" && !strings.HasPrefix(href, "#") && !isNoiseDoc(title, href) {
				abs := href
				if baseURL != nil {
					if u, err := baseURL.Parse(href); err == nil {
						abs = u.String()
					}
				}
				if !seen[abs] {
					seen[abs] = true
					cands = append(cands, cand{title: title, url: abs})
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	if len(cands) > 15 {
		cands = cands[:15]
	}

	docs := make([]parse.Document, len(cands))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	pubFallback := resp.FetchedAt.Format(time.RFC3339)
	headers := buildHeaders(src.Params)

	for i, c := range cands {
		wg.Add(1)
		go func(idx int, item cand) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			bodyText := item.title
			pub := pubFallback
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			artResp, err := s.client.Get(ctx, item.url, nil, headers)
			cancel()
			if err == nil && artResp.StatusCode >= 200 && artResp.StatusCode < 300 {
				if ext, err := extract.CompileHTML(artResp.Body, nil, extract.Options{FinalURL: item.url}); err == nil {
					if t := strings.TrimSpace(ext.MarkdownBody); len([]rune(t)) > len([]rune(bodyText)) {
						bodyText = t
					}
					if ext.PublishTime != nil && *ext.PublishTime != "" {
						pub = *ext.PublishTime
					}
				}
			}
			docs[idx] = parse.Document{
				DocID:       evidence.SHA256String(src.ID + "|" + item.url),
				Title:       item.title,
				Body:        bodyText,
				URL:         strPtr(item.url),
				PublishTime: strPtr(pub),
				Source:      sourceNameOf(src),
				EvidenceID:  evidenceID,
			}
		}(i, c)
	}
	wg.Wait()
	return s.persistDocs(src, resp, seriesIDs, docs, dryRun, jobID, dataHome, evidenceID)
}

func (s *Service) persistDocs(
	src *sources.Source,
	resp *fetch.Response,
	seriesIDs []string,
	docs []parse.Document,
	dryRun bool,
	jobID, dataHome, evidenceID string,
) (*CollectResult, error) {
	result := &CollectResult{JobID: jobID, Status: "ok", WrittenFiles: []string{}, Evidence: []collectEvidence{}}
	if len(docs) == 0 {
		result.Status = "skipped"
		reason := "未解析到有效文档条目"
		result.Reason = &reason
		return result, nil
	}
	var written *string
	if !dryRun {
		path, err := output.WriteNDJSON(intermediateDir(dataHome), "docs_"+src.ID+".ndjson", docsToAny(docs))
		if err != nil {
			return nil, err
		}
		written = &path
		result.WrittenFiles = append(result.WrittenFiles, path)
	}
	sid := src.ID
	if len(seriesIDs) > 0 {
		sid = seriesIDs[0]
	}
	status := resp.StatusCode
	result.Evidence = append(result.Evidence, collectEvidence{
		EvidenceID:      evidenceID,
		SourceID:        src.ID,
		SeriesID:        sid,
		Rows:            len(docs),
		ReleaseTimeRule: "realtime_doc",
		File:            written,
		HTTPStatus:      &status,
		ResponseSHA256:  evidence.SHA256Hex(resp.Body),
		RequestURL:      resp.URL,
		FetchedAt:       resp.FetchedAt.Format(time.RFC3339),
	})
	return result, nil
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func docsToAny(docs []parse.Document) []any {
	out := make([]any, len(docs))
	for i := range docs {
		out[i] = docs[i]
	}
	return out
}

func intParamOr(m map[string]any, key string, def int) int {
	if v, ok := m[key].(float64); ok && v > 0 {
		return int(v)
	}
	return def
}

func strParam(m map[string]any, key, def string) string {
	if v, ok := m[key].(string); ok && v != "" {
		return v
	}
	return def
}

func normalizeDocTime(v any, fallback time.Time) string {
	switch t := v.(type) {
	case float64:
		if t > 1e9 {
			return time.Unix(int64(t), 0).Format(time.RFC3339)
		}
	case string:
		s := strings.TrimSpace(t)
		if s != "" && s != "<nil>" {
			return s
		}
	}
	return fallback.Format(time.RFC3339)
}

func extractNodeText(n *html.Node) string {
	if n.Type == html.TextNode {
		return n.Data
	}
	var b strings.Builder
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		b.WriteString(extractNodeText(c))
	}
	return b.String()
}
