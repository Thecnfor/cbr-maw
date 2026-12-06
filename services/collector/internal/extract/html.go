package extract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/html"

	"cbr-maw/services/collector/internal/clean"
)

var (
	reZeroWidth   = regexp.MustCompile("[\u200b\u200c\u200d\u2060\ufeff]")
	reMultiSpace  = regexp.MustCompile(`[ \t\f\v]+`)
	reMultiBlank  = regexp.MustCompile(`\n{3,}`)
	reDateTime    = regexp.MustCompile(`(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?`)
	reBearerToken = regexp.MustCompile(`(?i)(bearer\s+[a-z0-9._\-]{12,}|sk-[a-z0-9]{16,}|(api_key|token|secret)=[a-z0-9._\-]{8,})`)
	reUnitHint    = regexp.MustCompile(`(?:单位|unit)[：:\s]*([%％万亿美港欧日元点个家亿元]+)`)
	reClauseLine  = regexp.MustCompile(`^(第[一二三四五六七八九十百千0-9]+[条章节款]|[（(][一二三四五六七八九十0-9]+[)）])`)
)

// DetectPageGate 检测 HTTP 响应与 HTML 是否命中反爬挑战、登录墙或 SPA 空壳。
func DetectPageGate(statusCode int, headers http.Header, raw []byte, finalURL string) ProbeStatus {
	if statusCode == 451 {
		return ProbeStatus{Status: "restricted", Reason: "HTTP 451 受法务或区域访问策略限制"}
	}
	if headers != nil && strings.EqualFold(strings.TrimSpace(headers.Get("cf-mitigated")), "challenge") {
		return ProbeStatus{Status: "restricted", Reason: "命中 Cloudflare challenge 门禁，禁止自动绕过"}
	}
	low := strings.ToLower(string(raw))
	if len(low) > 65536 {
		low = low[:65536]
	}
	challengeMarkers := []string{
		"cf-turnstile", "challenges.cloudflare.com", "verify you are human",
		"g-recaptcha", "h-captcha", "hcaptcha.com", "altcha-widget",
		"just a moment...", "attention required! | cloudflare",
	}
	for _, marker := range challengeMarkers {
		if strings.Contains(low, marker) {
			return ProbeStatus{Status: "restricted", Reason: "检测到人机验证/反机器人挑战门禁（" + marker + "），已停止抓取"}
		}
	}
	if statusCode == http.StatusUnauthorized {
		return ProbeStatus{Status: "need_login", Reason: "上游返回 HTTP 401 需要登录态"}
	}
	if statusCode == http.StatusForbidden {
		if strings.Contains(low, "captcha") || strings.Contains(low, "cloudflare") || strings.Contains(low, "access denied") {
			return ProbeStatus{Status: "restricted", Reason: "上游返回 HTTP 403 访问拒绝"}
		}
		return ProbeStatus{Status: "need_login", Reason: "上游返回 HTTP 403，可能需要授权或登录"}
	}
	if looksLikeLoginPage(finalURL, low) {
		return ProbeStatus{Status: "need_login", Reason: "页面跳转至登录入口"}
	}
	if looksLikeSpaShell(raw) && !hasSSRPayload(raw) {
		return ProbeStatus{Status: "need_render", Reason: "检测到前端 SPA 空壳且无内嵌 SSR 状态"}
	}
	return ProbeStatus{Status: "ok"}
}

func looksLikeLoginPage(finalURL, lowHTML string) bool {
	u := strings.ToLower(finalURL)
	for _, seg := range []string{"/login", "/signin", "/sign-in", "/sso/", "/oauth/authorize"} {
		if strings.Contains(u, seg) {
			return true
		}
	}
	if strings.Contains(lowHTML, `type="password"`) || strings.Contains(lowHTML, `type='password'`) {
		return len(stripAllTags(lowHTML)) < 800
	}
	return false
}

func looksLikeSpaShell(raw []byte) bool {
	text, _, _ := clean.DecodeTextWithEncoding(raw)
	low := strings.ToLower(text)
	hasMount := strings.Contains(low, `id="root"`) ||
		strings.Contains(low, `id='root'`) ||
		strings.Contains(low, `id="app"`) ||
		strings.Contains(low, `id='app'`) ||
		strings.Contains(low, `id="__next"`) ||
		strings.Contains(low, `ng-app`)
	if !hasMount {
		return false
	}
	visible := stripScriptsAndTags(text)
	return utf8.RuneCountInString(strings.TrimSpace(visible)) < 120
}

func hasSSRPayload(raw []byte) bool {
	s := string(raw)
	return strings.Contains(s, `__NEXT_DATA__`) ||
		strings.Contains(s, `__NUXT__`) ||
		strings.Contains(s, `window.__INITIAL_STATE__`)
}

// CompileHTML 执行 S1–S6 + S8 八阶段 HTML 预处理管线。
func CompileHTML(raw []byte, xhrJSON []byte, opts Options) (*StructuredDocumentV1, error) {
	// S1: 字符集探测解码与零宽控制字符清洗
	decoded, encoding, err := clean.DecodeTextWithEncoding(raw)
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "字符集解码失败: " + err.Error()}
	}
	decoded = sanitizeControlChars(decoded)

	// S8 前置乱码率门禁
	ratio := replacementRatio(decoded)
	if ratio > 0.02 {
		return nil, &GateError{
			Kind:   "E_PARSE",
			Reason: fmt.Sprintf("乱码率 %.2f%% 超过 2%% 门禁阈值", ratio*100),
		}
	}

	docNode, err := html.Parse(strings.NewReader(decoded))
	if err != nil {
		return nil, &GateError{Kind: "E_PARSE", Reason: "HTML 解析失败: " + err.Error()}
	}

	baseURL := resolveBaseURL(opts.FinalURL, opts.URL)
	// S2: 四级元数据与严格 PIT 时点抽取
	meta := extractMetadata(docNode, decoded, opts.TZOffset)
	// 检查是否有 SSR 内嵌状态并提取补充文本/标题
	ssrSummary := extractSSRBlocks(docNode)
	if meta.Title == "" && ssrSummary.Title != "" {
		meta.Title = ssrSummary.Title
	}
	fetchMode := opts.FetchMode
	if fetchMode == "" {
		fetchMode = "static"
	}
	if ssrSummary.Found && fetchMode == "static" {
		fetchMode = "ssr_state"
	}

	// S3: DOM 语义剪枝与反隐藏注入
	pruneDOM(docNode)

	// S4 + S5 + S6: 抽取正文、大纲树、二维表格、引用式超链接字典
	builder := newDocBuilder(baseURL)
	mainNode := findMainContentNode(docNode)
	if mainNode != nil {
		builder.walkNode(mainNode)
	}
	if len(strings.TrimSpace(builder.markdown())) < 40 && ssrSummary.Body != "" {
		builder.addParagraph(ssrSummary.Body)
	}
	if len(xhrJSON) > 0 {
		appendXHRData(&builder, xhrJSON)
	}

	mdBody := redactSecrets(builder.finalizeMarkdown())
	// 补齐行号范围
	outline := recomputeOutlineLines(builder.outline, mdBody)
	summaryLead := buildSummaryLead(mdBody, meta.Description)

	// S8 终检乱码率与有效内容
	if ratio := replacementRatio(mdBody); ratio > 0.02 {
		return nil, &GateError{
			Kind:   "E_PARSE",
			Reason: fmt.Sprintf("正文乱码率 %.2f%% 超过 2%% 门禁阈值", ratio*100),
		}
	}

	pitGrade := "unverified_publish_time"
	availableAt := opts.FetchedAt
	rule := opts.ReleaseRule
	if meta.PublishTime != nil && *meta.PublishTime != "" {
		pitGrade = "strict"
		availableAt = *meta.PublishTime
		if rule == "" {
			rule = meta.Rule
		}
	} else if rule == "" {
		rule = "unverified_publish_time: fallback available_at=fetched_at"
	}

	canonicalURL := opts.FinalURL
	if canonicalURL == "" {
		canonicalURL = opts.URL
	}
	if meta.Canonical != "" {
		canonicalURL = meta.Canonical
	}

	rawSHA := clean.SHA256Hex(raw)
	contentHash := clean.ContentHash(meta.Title, mdBody)
	docKey := canonicalURL + "|" + contentHash
	if meta.PublishTime != nil {
		docKey = canonicalURL + "|" + *meta.PublishTime
	}
	docID := "doc_" + clean.SHA256String(docKey)[:16]
	snapID := opts.SnapID
	if snapID == "" {
		snapID = "snap_" + clean.SHA256String(canonicalURL + "|" + opts.FetchedAt)[:16]
	}
	title := meta.Title
	if title == "" {
		title = canonicalURL
	}

	linkDensity := 0.0
	charCount := utf8.RuneCountInString(mdBody)
	if charCount > 0 && len(builder.links) > 0 {
		var linkChars int
		for _, l := range builder.links {
			linkChars += utf8.RuneCountInString(l.AnchorText)
		}
		linkDensity = float64(linkChars) / float64(charCount)
	}

	return &StructuredDocumentV1{
		SchemaVersion:   "structured_doc.v1",
		DocID:           docID,
		SnapID:          snapID,
		SourceID:        defaultStr(opts.SourceID, "ad_hoc_osint"),
		Category:        defaultStr(opts.Category, "osint_general"),
		Domain:          defaultStr(opts.Domain, "osint"),
		CanonicalURL:    canonicalURL,
		FinalURL:        defaultStr(opts.FinalURL, opts.URL),
		Title:           title,
		PublishTime:     meta.PublishTime,
		UpdatedTime:     meta.UpdatedTime,
		FetchedAt:       opts.FetchedAt,
		AvailableAt:     availableAt,
		ReleaseTimeRule: rule,
		PitGrade:        pitGrade,
		ModalityOrigin:  "digital_native",
		SummaryLead:     summaryLead,
		Outline:         outline,
		MarkdownBody:    mdBody,
		Tables:          builder.tables,
		Links:           builder.links,
		Provenance: DocProvenance{
			FetchMode:   fetchMode,
			HTTPStatus:  opts.HTTPStatus,
			RawSHA256:   rawSHA,
			ContentHash: contentHash,
			Encoding:    encoding,
			Untrusted:   true,
		},
		Quality: DocQuality{
			CharCount:            charCount,
			TableCount:           len(builder.tables),
			LinkDensity:          linkDensity,
			ReplacementCharRatio: ratio,
		},
	}, nil
}

// ---------------------------------------------------------------------------
// S1 / S8 文本与质量工具
// ---------------------------------------------------------------------------

func sanitizeControlChars(s string) string {
	s = reZeroWidth.ReplaceAllString(s, "")
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r == '\n' || r == '\t' || (r >= 0x20 && r != 0x7f) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func replacementRatio(s string) float64 {
	total := utf8.RuneCountInString(s)
	if total == 0 {
		return 0
	}
	bad := strings.Count(s, string(utf8.RuneError))
	return float64(bad) / float64(total)
}

func redactSecrets(s string) string {
	return reBearerToken.ReplaceAllString(s, "[REDACTED_CREDENTIAL]")
}

// ---------------------------------------------------------------------------
// S2 元数据与四级 PIT 时点提取
// ---------------------------------------------------------------------------

type pageMeta struct {
	Title       string
	Description string
	Canonical   string
	PublishTime *string
	UpdatedTime *string
	Rule        string
}

func extractMetadata(root *html.Node, rawHTML, tzOffset string) pageMeta {
	var m pageMeta
	if tzOffset == "" {
		tzOffset = "+08:00"
	}

	var jsonLdPub, jsonLdUpd, metaPub, metaUpd, timeTag string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch strings.ToLower(n.Data) {
			case "title":
				if m.Title == "" {
					m.Title = strings.TrimSpace(textContent(n))
				}
			case "link":
				if strings.EqualFold(attrVal(n, "rel"), "canonical") && m.Canonical == "" {
					m.Canonical = strings.TrimSpace(attrVal(n, "href"))
				}
			case "meta":
				name := strings.ToLower(firstNonEmpty(attrVal(n, "name"), attrVal(n, "property"), attrVal(n, "http-equiv")))
				content := strings.TrimSpace(attrVal(n, "content"))
				if content != "" {
					switch name {
					case "og:title", "twitter:title":
						if m.Title == "" {
							m.Title = content
						}
					case "description", "og:description":
						if m.Description == "" {
							m.Description = content
						}
					case "article:published_time", "pubdate", "publishdate", "firstpublishedtime", "dc.date.issued", "date":
						if metaPub == "" {
							metaPub = content
						}
					case "article:modified_time", "og:updated_time", "lastmodified":
						if metaUpd == "" {
							metaUpd = content
						}
					}
				}
			case "time":
				if timeTag == "" {
					timeTag = firstNonEmpty(strings.TrimSpace(attrVal(n, "datetime")), strings.TrimSpace(textContent(n)))
				}
			case "script":
				if strings.EqualFold(attrVal(n, "type"), "application/ld+json") {
					p, u, t := parseJSONLD(textContent(n))
					if jsonLdPub == "" && p != "" {
						jsonLdPub = p
					}
					if jsonLdUpd == "" && u != "" {
						jsonLdUpd = u
					}
					if m.Title == "" && t != "" {
						m.Title = t
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)

	// 4 级优先级：JSON-LD → Meta → <time> → 正文版头日期正则
	candidates := []struct {
		raw  string
		rule string
	}{
		{jsonLdPub, "json_ld:datePublished"},
		{metaPub, "meta:publish_time"},
		{timeTag, "html:time_tag"},
	}
	for _, c := range candidates {
		if parsed := parseFlexibleTime(c.raw, tzOffset); parsed != "" {
			p := parsed
			m.PublishTime = &p
			m.Rule = c.rule
			break
		}
	}
	if m.PublishTime == nil {
		// 仅扫描文本首部 1500 字符寻找版头发布日期（如 "发布时间：2026年11月28日 17:00"）
		headText := stripScriptsAndTags(rawHTML)
		if len(headText) > 2000 {
			headText = headText[:2000]
		}
		if parsed := extractHeaderTime(headText, tzOffset); parsed != "" {
			p := parsed
			m.PublishTime = &p
			m.Rule = "header_regex"
		}
	}

	for _, u := range []string{jsonLdUpd, metaUpd} {
		if parsed := parseFlexibleTime(u, tzOffset); parsed != "" {
			up := parsed
			m.UpdatedTime = &up
			break
		}
	}
	return m
}

func parseJSONLD(raw string) (pub, upd, title string) {
	var obj map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &obj); err != nil {
		var arr []map[string]any
		if err2 := json.Unmarshal([]byte(strings.TrimSpace(raw)), &arr); err2 == nil && len(arr) > 0 {
			obj = arr[0]
		} else {
			return "", "", ""
		}
	}
	if v, ok := obj["datePublished"].(string); ok {
		pub = v
	}
	if v, ok := obj["dateModified"].(string); ok {
		upd = v
	}
	if v, ok := obj["headline"].(string); ok {
		title = v
	} else if v, ok := obj["name"].(string); ok {
		title = v
	}
	return pub, upd, title
}

func parseFlexibleTime(raw, tzOffset string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	for _, layout := range []string{
		time.RFC3339Nano,
		time.RFC3339,
		time.RFC1123Z,
		time.RFC1123,
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
		"2006/01/02 15:04:05",
		"2006/01/02",
	} {
		if t, err := time.Parse(layout, s); err == nil {
			if strings.ContainsAny(layout, "Z07") && (strings.HasSuffix(s, "Z") || strings.Contains(s, "+") || strings.LastIndex(s, "-") > 9) {
				return t.Format(time.RFC3339)
			}
			loc := parseTZLocation(tzOffset)
			return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, loc).Format(time.RFC3339)
		}
	}
	return extractHeaderTime(s, tzOffset)
}

func extractHeaderTime(s, tzOffset string) string {
	m := reDateTime.FindStringSubmatch(s)
	if len(m) == 0 {
		return ""
	}
	yr, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	dy, _ := strconv.Atoi(m[3])
	if yr < 1990 || yr > 2100 || mo < 1 || mo > 12 || dy < 1 || dy > 31 {
		return ""
	}
	hr, _ := strconv.Atoi(m[4])
	mi, _ := strconv.Atoi(m[5])
	sc, _ := strconv.Atoi(m[6])
	loc := parseTZLocation(tzOffset)
	return time.Date(yr, time.Month(mo), dy, hr, mi, sc, 0, loc).Format(time.RFC3339)
}

func parseTZLocation(tz string) *time.Location {
	tz = strings.TrimSpace(tz)
	if len(tz) == 6 && (tz[0] == '+' || tz[0] == '-') && tz[3] == ':' {
		h, err1 := strconv.Atoi(tz[1:3])
		m, err2 := strconv.Atoi(tz[4:6])
		if err1 == nil && err2 == nil {
			sign := 1
			if tz[0] == '-' {
				sign = -1
			}
			return time.FixedZone(tz, sign*(h*3600+m*60))
		}
	}
	return time.FixedZone("+08:00", 8*3600)
}

// ---------------------------------------------------------------------------
// SSR 内嵌状态提取
// ---------------------------------------------------------------------------

type ssrData struct {
	Found bool
	Title string
	Body  string
}

func extractSSRBlocks(root *html.Node) ssrData {
	var out ssrData
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && strings.EqualFold(n.Data, "script") {
			id := attrVal(n, "id")
			raw := strings.TrimSpace(textContent(n))
			if id == "__NEXT_DATA__" && raw != "" {
				out.Found = true
				var parsed map[string]any
				if json.Unmarshal([]byte(raw), &parsed) == nil {
					t, b := collectJSONText(parsed)
					if out.Title == "" {
						out.Title = t
					}
					if out.Body == "" {
						out.Body = b
					}
				}
			} else if strings.Contains(raw, "window.__INITIAL_STATE__") || strings.Contains(raw, "window.__NUXT__") {
				out.Found = true
				if idx := strings.Index(raw, "{"); idx >= 0 {
					end := strings.LastIndex(raw, "}")
					if end > idx {
						var parsed map[string]any
						if json.Unmarshal([]byte(raw[idx:end+1]), &parsed) == nil {
							t, b := collectJSONText(parsed)
							if out.Title == "" {
								out.Title = t
							}
							if out.Body == "" {
								out.Body = b
							}
						}
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return out
}

func collectJSONText(m map[string]any) (title string, body string) {
	var parts []string
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, val := range x {
				kl := strings.ToLower(k)
				if s, ok := val.(string); ok {
					s = strings.TrimSpace(stripAllTags(s))
					if s == "" {
						continue
					}
					if title == "" && (kl == "title" || kl == "headline") {
						title = s
					} else if (kl == "content" || kl == "body" || kl == "text" || kl == "summary" || kl == "description") && utf8.RuneCountInString(s) > 20 {
						parts = append(parts, s)
					}
				} else {
					walk(val)
				}
			}
		case []any:
			for _, item := range x {
				walk(item)
			}
		}
	}
	walk(m)
	return title, strings.Join(parts, "\n\n")
}

// ---------------------------------------------------------------------------
// S3 DOM 语义剪枝与反隐藏注入
// ---------------------------------------------------------------------------

func pruneDOM(root *html.Node) {
	var next *html.Node
	for c := root.FirstChild; c != nil; c = next {
		next = c.NextSibling
		if c.Type == html.CommentNode {
			root.RemoveChild(c)
			continue
		}
		if c.Type == html.ElementNode {
			tag := strings.ToLower(c.Data)
			if isNoiseTag(tag) || isHiddenNode(c) {
				root.RemoveChild(c)
				continue
			}
		}
		pruneDOM(c)
	}
}

func isNoiseTag(tag string) bool {
	switch tag {
	case "script", "style", "noscript", "iframe", "svg", "nav", "footer", "aside", "form", "button":
		return true
	}
	return false
}

func isHiddenNode(n *html.Node) bool {
	for _, a := range n.Attr {
		k := strings.ToLower(a.Key)
		v := strings.ToLower(strings.TrimSpace(a.Val))
		if k == "hidden" {
			return true
		}
		if k == "aria-hidden" && v == "true" {
			return true
		}
		if k == "style" {
			compact := strings.ReplaceAll(v, " ", "")
			if strings.Contains(compact, "display:none") ||
				strings.Contains(compact, "visibility:hidden") ||
				strings.Contains(compact, "opacity:0;") ||
				strings.HasSuffix(compact, "opacity:0") ||
				strings.Contains(compact, "font-size:0") {
				return true
			}
			// 简易同色检测（如 color:#fff;background:#fff）
			if color, ok1 := extractStyleProp(compact, "color"); ok1 {
				if bg, ok2 := extractStyleProp(compact, "background-color"); ok2 && color == bg {
					return true
				}
				if bg, ok2 := extractStyleProp(compact, "background"); ok2 && color == bg {
					return true
				}
			}
		}
	}
	return false
}

func extractStyleProp(compactStyle, prop string) (string, bool) {
	prefix := prop + ":"
	idx := strings.Index(compactStyle, prefix)
	if idx < 0 {
		return "", false
	}
	rest := compactStyle[idx+len(prefix):]
	if semi := strings.Index(rest, ";"); semi >= 0 {
		rest = rest[:semi]
	}
	if rest == "" {
		return "", false
	}
	return rest, true
}

func findMainContentNode(root *html.Node) *html.Node {
	for _, target := range []string{"article", "main"} {
		if found := findFirstTag(root, target); found != nil {
			return found
		}
	}
	if body := findFirstTag(root, "body"); body != nil {
		return body
	}
	return root
}

func findFirstTag(n *html.Node, tag string) *html.Node {
	if n.Type == html.ElementNode && strings.EqualFold(n.Data, tag) {
		return n
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if f := findFirstTag(c, tag); f != nil {
			return f
		}
	}
	return nil
}

// ---------------------------------------------------------------------------
// S4 + S5 + S6 正文、大纲树、二维表展开与引用链接字典
// ---------------------------------------------------------------------------

type docBuilder struct {
	baseURL    *url.URL
	blocks     []string
	outline    []OutlineSection
	tables     []DocTable
	links      []DocLink
	linkIndex  map[string]string
	currentSec string
	secCounter int
	tblCounter int
}

func newDocBuilder(baseURL *url.URL) docBuilder {
	return docBuilder{
		baseURL:    baseURL,
		linkIndex:  map[string]string{},
		currentSec: "sec-0",
	}
}

func (b *docBuilder) ensureSection() string {
	if b.currentSec == "sec-0" && len(b.outline) == 0 {
		b.secCounter++
		id := fmt.Sprintf("sec-%d", b.secCounter)
		b.currentSec = id
		b.outline = append(b.outline, OutlineSection{
			SectionID: id,
			Level:     1,
			Heading:   "正文",
			TableIDs:  []string{},
		})
	}
	return b.currentSec
}

func (b *docBuilder) addHeading(level int, text string) {
	text = normalizeInline(text)
	if text == "" {
		return
	}
	if level < 1 {
		level = 1
	} else if level > 4 {
		level = 4
	}
	b.secCounter++
	id := fmt.Sprintf("sec-%d", b.secCounter)
	b.currentSec = id
	b.outline = append(b.outline, OutlineSection{
		SectionID: id,
		Level:     level,
		Heading:   text,
		TableIDs:  []string{},
	})
	b.blocks = append(b.blocks, fmt.Sprintf("%s %s <!-- %s -->", strings.Repeat("#", level), text, id))
}

func (b *docBuilder) addParagraph(text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	b.ensureSection()
	b.blocks = append(b.blocks, text)
}

func (b *docBuilder) registerLink(rawHref, anchor string) (string, bool) {
	resolved := cleanTrackersAndResolve(b.baseURL, rawHref)
	if resolved == "" {
		return "", false
	}
	anchor = normalizeInline(anchor)
	if anchor == "" {
		anchor = resolved
	}
	if refID, ok := b.linkIndex[resolved]; ok {
		return refID, true
	}
	refID := fmt.Sprintf("L%d", len(b.links)+1)
	b.linkIndex[resolved] = refID

	kind := "external"
	if b.baseURL != nil {
		if u, err := url.Parse(resolved); err == nil && strings.EqualFold(u.Hostname(), b.baseURL.Hostname()) {
			kind = "same_site"
		}
	}
	var mimeHint *string
	low := strings.ToLower(resolved)
	for ext, mime := range map[string]string{
		".pdf":  "application/pdf",
		".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		".xls":  "application/vnd.ms-excel",
		".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		".csv":  "text/csv",
	} {
		if strings.Contains(low, ext) {
			kind = "attachment"
			m := mime
			mimeHint = &m
			break
		}
	}

	b.links = append(b.links, DocLink{
		RefID:      refID,
		URL:        resolved,
		AnchorText: anchor,
		Kind:       kind,
		MimeHint:   mimeHint,
	})
	return refID, true
}

func (b *docBuilder) walkNode(n *html.Node) {
	if n.Type == html.TextNode {
		t := normalizeInline(n.Data)
		if t != "" {
			b.addParagraph(t)
		}
		return
	}
	if n.Type != html.ElementNode {
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			b.walkNode(c)
		}
		return
	}
	tag := strings.ToLower(n.Data)
	switch tag {
	case "h1", "h2", "h3", "h4":
		lvl, _ := strconv.Atoi(tag[1:])
		b.addHeading(lvl, b.renderInline(n))
	case "p", "blockquote":
		txt := strings.TrimSpace(b.renderInline(n))
		if txt != "" {
			b.addParagraph(txt)
		}
	case "li":
		txt := strings.TrimSpace(b.renderInline(n))
		if txt != "" {
			b.addParagraph("- " + txt)
		}
	case "pre":
		txt := strings.TrimSpace(textContent(n))
		if txt != "" {
			b.addParagraph("```\n" + txt + "\n```")
		}
	case "table":
		b.handleTable(n)
	case "div", "section", "article", "main", "body", "ul", "ol", "header":
		// 若 div/section 内不含子块级标签且主要是条文短句或超链接，直接按段落输出
		if (tag == "div" || tag == "section") && !hasBlockChildren(n) {
			txt := strings.TrimSpace(b.renderInline(n))
			if txt != "" && (reClauseLine.MatchString(txt) || utf8.RuneCountInString(txt) >= 8 || strings.Contains(txt, "][L")) {
				b.addParagraph(txt)
			}
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			b.walkNode(c)
		}
	default:
		txt := strings.TrimSpace(b.renderInline(n))
		if txt != "" {
			b.addParagraph(txt)
		}
	}
}

func hasBlockChildren(n *html.Node) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == html.ElementNode {
			switch strings.ToLower(c.Data) {
			case "div", "p", "section", "article", "h1", "h2", "h3", "h4", "table", "ul", "ol", "blockquote", "pre":
				return true
			}
		}
	}
	return false
}

func (b *docBuilder) renderInline(n *html.Node) string {
	if n.Type == html.TextNode {
		return normalizeInline(n.Data)
	}
	if n.Type != html.ElementNode {
		return ""
	}
	tag := strings.ToLower(n.Data)
	if tag == "br" {
		return "\n"
	}
	if tag == "a" {
		href := attrVal(n, "href")
		anchor := normalizeInline(textContent(n))
		if refID, ok := b.registerLink(href, anchor); ok {
			if anchor == "" {
				anchor = refID
			}
			return fmt.Sprintf("[%s][%s]", anchor, refID)
		}
		return anchor
	}
	var parts []string
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if s := b.renderInline(c); s != "" {
			parts = append(parts, s)
		}
	}
	return strings.TrimSpace(strings.Join(parts, " "))
}

// handleTable S5: 二维表格 rowspan/colspan 展开、复合表头 "/" 拍平、单位提取、小表内联 GFM / 大表留预览+独立 JSON。
func (b *docBuilder) handleTable(tbl *html.Node) {
	secID := b.ensureSection()
	b.tblCounter++
	tableID := fmt.Sprintf("tbl-%02d", b.tblCounter)

	caption := ""
	var footnotes []string
	var theadRows, bodyRows []*html.Node

	var collectRows func(*html.Node, bool)
	collectRows = func(n *html.Node, inHead bool) {
		if n.Type != html.ElementNode {
			return
		}
		switch strings.ToLower(n.Data) {
		case "caption":
			caption = normalizeInline(textContent(n))
		case "thead":
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				collectRows(c, true)
			}
		case "tfoot":
			t := normalizeInline(textContent(n))
			if t != "" {
				footnotes = append(footnotes, t)
			}
		case "tr":
			if inHead {
				theadRows = append(theadRows, n)
			} else {
				bodyRows = append(bodyRows, n)
			}
		default:
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				collectRows(c, inHead)
			}
		}
	}
	collectRows(tbl, false)

	// 若无显式 <thead>，将前部连续全 <th> 行视作表头
	if len(theadRows) == 0 && len(bodyRows) > 0 {
		headEnd := 0
		for headEnd < len(bodyRows) && isHeaderRow(bodyRows[headEnd]) {
			headEnd++
		}
		if headEnd == 0 {
			headEnd = 1
		}
		theadRows = bodyRows[:headEnd]
		bodyRows = bodyRows[headEnd:]
	}

	allRows := append(append([]*html.Node{}, theadRows...), bodyRows...)
	grid := expandTableGrid(allRows)
	if len(grid) == 0 {
		return
	}

	headCount := len(theadRows)
	if headCount > len(grid) {
		headCount = len(grid)
	}
	headers := flattenHeaders(grid[:headCount])
	dataGrid := grid[headCount:]
	if len(headers) == 0 {
		return
	}

	// 检测单位线索
	var unitHint *string
	searchText := caption + " " + strings.Join(headers, " ") + " " + strings.Join(footnotes, " ")
	if m := reUnitHint.FindStringSubmatch(searchText); len(m) > 1 {
		u := m[1]
		unitHint = &u
	}

	colCount := len(headers)
	rows := make([][]TableCell, 0, len(dataGrid))
	colNumericHits := make([]int, colCount)
	colDateHits := make([]int, colCount)

	for _, r := range dataGrid {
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
					colNumericHits[c]++
				} else if _, ok := clean.ParseDate(rawVal, ""); ok {
					colDateHits[c]++
				}
			}
			rowCells[c] = cell
		}
		rows = append(rows, rowCells)
	}

	colTypes := make([]string, colCount)
	for c := 0; c < colCount; c++ {
		switch {
		case colDateHits[c] > 0 && colDateHits[c] >= len(rows)/2:
			colTypes[c] = "date"
		case colNumericHits[c] > 0 && colNumericHits[c] >= len(rows)/2:
			colTypes[c] = "number"
		default:
			colTypes[c] = "text"
		}
	}

	b.tables = append(b.tables, DocTable{
		TableID:        tableID,
		SectionID:      secID,
		Caption:        caption,
		UnitHint:       unitHint,
		ModalityOrigin: "digital_native",
		Headers:        headers,
		ColumnTypes:    colTypes,
		Rows:           rows,
		Footnotes:      footnotes,
	})
	if len(b.outline) > 0 {
		last := &b.outline[len(b.outline)-1]
		last.TableIDs = append(last.TableIDs, tableID)
	}

	// 小表（<=8 列且 <=30 行）内联 GFM；大表留前 5 行预览与指针注解
	previewRows := len(rows)
	isLarge := colCount > 8 || len(rows) > 30
	if isLarge && previewRows > 5 {
		previewRows = 5
	}
	var md strings.Builder
	if caption != "" {
		md.WriteString(fmt.Sprintf("**%s**", caption))
		if unitHint != nil {
			md.WriteString(fmt.Sprintf("（单位：%s）", *unitHint))
		}
		md.WriteString("\n")
	}
	md.WriteString("| " + strings.Join(headers, " | ") + " |\n")
	sep := make([]string, colCount)
	for i := range sep {
		sep[i] = "---"
	}
	md.WriteString("| " + strings.Join(sep, " | ") + " |\n")
	for i := 0; i < previewRows; i++ {
		vals := make([]string, colCount)
		for c := 0; c < colCount; c++ {
			vals[c] = strings.ReplaceAll(rows[i][c].Raw, "|", "\\|")
		}
		md.WriteString("| " + strings.Join(vals, " | ") + " |\n")
	}
	if isLarge {
		md.WriteString(fmt.Sprintf("<!-- table:%s rows=%d -->", tableID, len(rows)))
	}
	b.blocks = append(b.blocks, strings.TrimSpace(md.String()))
}

func isHeaderRow(tr *html.Node) bool {
	hasCell := false
	for c := tr.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == html.ElementNode {
			t := strings.ToLower(c.Data)
			if t == "td" {
				return false
			}
			if t == "th" {
				hasCell = true
			}
		}
	}
	return hasCell
}

func expandTableGrid(trNodes []*html.Node) [][]string {
	grid := make([][]string, len(trNodes))
	occupied := make([]map[int]bool, len(trNodes))
	for i := range occupied {
		occupied[i] = map[int]bool{}
	}
	maxCols := 0
	for rIdx, tr := range trNodes {
		colIdx := 0
		for c := tr.FirstChild; c != nil; c = c.NextSibling {
			if c.Type != html.ElementNode {
				continue
			}
			t := strings.ToLower(c.Data)
			if t != "th" && t != "td" {
				continue
			}
			for occupied[rIdx][colIdx] {
				colIdx++
			}
			rs, _ := strconv.Atoi(attrVal(c, "rowspan"))
			if rs < 1 {
				rs = 1
			}
			cs, _ := strconv.Atoi(attrVal(c, "colspan"))
			if cs < 1 {
				cs = 1
			}
			val := normalizeInline(textContent(c))
			for dr := 0; dr < rs && rIdx+dr < len(trNodes); dr++ {
				for dc := 0; dc < cs; dc++ {
					targetCol := colIdx + dc
					for len(grid[rIdx+dr]) <= targetCol {
						grid[rIdx+dr] = append(grid[rIdx+dr], "")
					}
					grid[rIdx+dr][targetCol] = val
					occupied[rIdx+dr][targetCol] = true
					if targetCol+1 > maxCols {
						maxCols = targetCol + 1
					}
				}
			}
			colIdx += cs
		}
	}
	for i := range grid {
		for len(grid[i]) < maxCols {
			grid[i] = append(grid[i], "")
		}
	}
	return grid
}

func flattenHeaders(headRows [][]string) []string {
	if len(headRows) == 0 {
		return nil
	}
	cols := len(headRows[0])
	out := make([]string, cols)
	for c := 0; c < cols; c++ {
		var parts []string
		var prev string
		for r := 0; r < len(headRows); r++ {
			if c >= len(headRows[r]) {
				continue
			}
			val := strings.TrimSpace(headRows[r][c])
			if val == "" || val == prev {
				continue
			}
			parts = append(parts, val)
			prev = val
		}
		if len(parts) == 0 {
			out[c] = fmt.Sprintf("col_%d", c+1)
		} else {
			out[c] = strings.Join(parts, "/")
		}
	}
	return out
}

func (b *docBuilder) markdown() string {
	return strings.Join(b.blocks, "\n\n")
}

func (b *docBuilder) finalizeMarkdown() string {
	body := strings.TrimSpace(b.markdown())
	body = reMultiBlank.ReplaceAllString(body, "\n\n")
	if len(b.links) > 0 {
		var refs strings.Builder
		refs.WriteString("\n\n")
		for _, l := range b.links {
			refs.WriteString(fmt.Sprintf("[%s]: %s\n", l.RefID, l.URL))
		}
		body += refs.String()
	}
	return strings.TrimSpace(body)
}

// ---------------------------------------------------------------------------
// 辅助工具
// ---------------------------------------------------------------------------

func recomputeOutlineLines(outline []OutlineSection, md string) []OutlineSection {
	if len(outline) == 0 {
		return outline
	}
	lines := strings.Split(md, "\n")
	if len(outline) == 1 && outline[0].Heading == "正文" {
		outline[0].StartLine = 1
		outline[0].EndLine = len(lines)
		outline[0].CharCount = utf8.RuneCountInString(md)
		return outline
	}
	secStarts := make(map[string]int, len(outline))
	for i, line := range lines {
		for _, sec := range outline {
			marker := "<!-- " + sec.SectionID + " -->"
			if strings.Contains(line, marker) {
				secStarts[sec.SectionID] = i + 1
			}
		}
	}
	for i := range outline {
		start := secStarts[outline[i].SectionID]
		if start == 0 {
			start = 1
		}
		end := len(lines)
		if i+1 < len(outline) {
			if nextStart := secStarts[outline[i+1].SectionID]; nextStart > start {
				end = nextStart - 1
			}
		}
		outline[i].StartLine = start
		outline[i].EndLine = end
		sliceText := strings.Join(lines[start-1:end], "\n")
		outline[i].CharCount = utf8.RuneCountInString(sliceText)
	}
	return outline
}

func buildSummaryLead(md, metaDesc string) string {
	for _, para := range strings.Split(md, "\n\n") {
		p := strings.TrimSpace(para)
		if p == "" || strings.HasPrefix(p, "#") || strings.HasPrefix(p, "|") || strings.HasPrefix(p, "[L") {
			continue
		}
		runes := []rune(p)
		if len(runes) > 300 {
			return string(runes[:300]) + "…"
		}
		return p
	}
	runes := []rune(strings.TrimSpace(metaDesc))
	if len(runes) > 300 {
		return string(runes[:300]) + "…"
	}
	return string(runes)
}

func appendXHRData(b *docBuilder, xhrRaw []byte) {
	var items []struct {
		URL  string `json:"url"`
		JSON any    `json:"json"`
	}
	if json.Unmarshal(xhrRaw, &items) != nil || len(items) == 0 {
		return
	}
	b.addHeading(2, "动态接口捕获数据")
	for _, it := range items {
		pretty, err := json.MarshalIndent(it.JSON, "", "  ")
		if err != nil {
			continue
		}
		txt := string(pretty)
		if len(txt) > 8000 {
			txt = txt[:8000] + "\n..."
		}
		b.addParagraph(fmt.Sprintf("来源接口：`%s`\n\n```json\n%s\n```", it.URL, txt))
	}
}

func resolveBaseURL(finalURL, origURL string) *url.URL {
	for _, candidate := range []string{finalURL, origURL} {
		if candidate != "" {
			if u, err := url.Parse(candidate); err == nil {
				return u
			}
		}
	}
	return nil
}

func cleanTrackersAndResolve(base *url.URL, raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.HasPrefix(raw, "#") || strings.HasPrefix(strings.ToLower(raw), "javascript:") || strings.HasPrefix(strings.ToLower(raw), "mailto:") {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	if base != nil {
		u = base.ResolveReference(u)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return ""
	}
	q := u.Query()
	for k := range q {
		kl := strings.ToLower(k)
		if strings.HasPrefix(kl, "utm_") || kl == "spm" || kl == "fbclid" || kl == "gclid" {
			q.Del(k)
		}
	}
	u.RawQuery = q.Encode()
	u.Fragment = ""
	return u.String()
}

func textContent(n *html.Node) string {
	if n == nil {
		return ""
	}
	var b bytes.Buffer
	var walk func(*html.Node)
	walk = func(cur *html.Node) {
		if cur.Type == html.TextNode {
			b.WriteString(cur.Data)
			b.WriteByte(' ')
		}
		for c := cur.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return b.String()
}

func normalizeInline(s string) string {
	s = sanitizeControlChars(s)
	s = strings.ReplaceAll(s, "\n", " ")
	s = reMultiSpace.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

func attrVal(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func defaultStr(v, fallback string) string {
	if strings.TrimSpace(v) != "" {
		return v
	}
	return fallback
}

func stripScriptsAndTags(s string) string {
	low := strings.ToLower(s)
	for _, tag := range []string{"script", "style", "noscript"} {
		for {
			start := strings.Index(low, "<"+tag)
			if start < 0 {
				break
			}
			end := strings.Index(low[start:], "</"+tag+">")
			if end < 0 {
				s = s[:start]
				low = low[:start]
				break
			}
			cutEnd := start + end + len(tag) + 3
			s = s[:start] + " " + s[cutEnd:]
			low = low[:start] + " " + low[cutEnd:]
		}
	}
	return stripAllTags(s)
}

func stripAllTags(s string) string {
	var b strings.Builder
	inTag := false
	for _, r := range s {
		switch r {
		case '<':
			inTag = true
		case '>':
			inTag = false
			b.WriteRune(' ')
		default:
			if !inTag {
				b.WriteRune(r)
			}
		}
	}
	return b.String()
}
