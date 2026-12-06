package inbox

import (
	"strings"
	"time"

	"cbr-maw/services/collector/internal/clean"
	"cbr-maw/services/collector/internal/parse"
	"cbr-maw/services/collector/internal/pit"
	"cbr-maw/services/collector/internal/series"
)

type observationGroup struct {
	SeriesID     string
	ReleaseRule  string
	MappingBasis string
	Rows         []parse.Observation
	Dropped      int
}

type observationResult struct {
	groups  []observationGroup
	dropped int
}

// columnCandidates 与参考实现 custom.py 的列候选对齐。
var (
	dateColumns = []string{"date", "trade_date", "obs_date", "日期", "交易日期", "时间", "time", "datetime"}
	// publish_time 是真实发布列，优先于观测日；date/time 只在没有发布列时兜底。
	releaseColumns = []string{"release_time", "publish_time", "发布时间", "公布时间", "availability_time", "released_at"}
	docTimeColumns = append(append([]string{}, releaseColumns...), dateColumns...)
	seriesColumns  = []string{"series_id", "series", "indicator", "code", "metric", "指标id", "指标编码", "指标代码", "序列", "序列id", "指标", "指标名称"}
	valueColumns   = []string{"value", "val", "close", "收盘", "收盘价", "数值", "值", "指标值", "latest", "price"}
	sourceColumns  = []string{"source", "来源", "media", "publisher"}
	titleColumns   = []string{"title", "标题", "headline", "news_title"}
	bodyColumns    = []string{"body", "content", "正文", "内容", "text", "summary"}
	urlColumns     = []string{"url", "link", "链接", "网址"}
	docIDColumns   = []string{"doc_id", "文档id", "docid", "id"}
)

func findColumn(header []string, candidates []string) (string, int) {
	lowered := make([]string, len(header))
	for i, h := range header {
		lowered[i] = strings.ToLower(strings.TrimSpace(h))
	}
	for _, cand := range candidates {
		for i, h := range lowered {
			if h == strings.ToLower(cand) {
				return header[i], i
			}
		}
	}
	return "", -1
}

// extractObservations 识别长表 / 宽表并清洗为观测行。
func extractObservations(table Table, overrides map[string]string) (observationResult, error) {
	var result observationResult
	_, dateIdx := findColumn(table.Header, dateColumns)
	if dateIdx < 0 {
		// 回退：首列若能解析出 ≥60% 日期则作为日期列。
		if len(table.Header) > 0 {
			ok := 0
			for _, row := range table.Rows {
				if _, valid := clean.ParseDate(row[0], ""); valid {
					ok++
				}
			}
			if len(table.Rows) > 0 && float64(ok)/float64(len(table.Rows)) >= 0.6 {
				dateIdx = 0
			}
		}
	}
	if dateIdx < 0 {
		return result, nil
	}
	_, releaseIdx := findColumn(table.Header, releaseColumns)
	_, sourceIdx := findColumn(table.Header, sourceColumns)
	_, seriesIdx := findColumn(table.Header, seriesColumns)
	_, valueIdx := findColumn(table.Header, valueColumns)

	// 长表模式：明确存在 series_id + value 列。
	if seriesIdx >= 0 && valueIdx >= 0 && seriesIdx != dateIdx && valueIdx != dateIdx {
		type longRow struct {
			rawSeries string
			obs       parse.Observation
		}
		groups := map[string]*observationGroup{}
		var order []string
		for _, row := range table.Rows {
			obsDate, ok := clean.ParseDate(row[dateIdx], "")
			if !ok {
				result.dropped++
				continue
			}
			value, ok := clean.ParseNumber(row[valueIdx])
			if !ok {
				result.dropped++
				continue
			}
			rawSeries := strings.TrimSpace(row[seriesIdx])
			sid, basis := series.ResolveColumn(rawSeries, table.Hint, overrides)
			rule := ruleFor(sid)
			rel, err := rule.ReleaseTime(obsDate)
			if err != nil {
				result.dropped++
				continue
			}
			if releaseIdx >= 0 {
				if explicit, ok := parseExplicitRelease(row[releaseIdx]); ok {
					rel = explicit
				}
			}
			obs := parse.Observation{
				SeriesID:    sid,
				ObsDate:     obsDate.Format("2006-01-02"),
				Value:       value,
				ReleaseTime: rel.Format(time.RFC3339),
				Source:      sourceName(row, sourceIdx, table.Hint),
				Unit:        series.Unit(sid),
				ReleaseRule: rule.Describe(),
			}
			g, ok := groups[sid]
			if !ok {
				g = &observationGroup{SeriesID: sid, ReleaseRule: rule.Describe(), MappingBasis: basis}
				groups[sid] = g
				order = append(order, sid)
			}
			g.Rows = append(g.Rows, obs)
		}
		for _, sid := range order {
			result.groups = append(result.groups, *groups[sid])
		}
		return result, nil
	}

	// 宽表模式：日期列之外的数值列逐列展开。
	skip := map[int]bool{dateIdx: true}
	if releaseIdx >= 0 {
		skip[releaseIdx] = true
	}
	if sourceIdx >= 0 {
		skip[sourceIdx] = true
	}
	seen := map[string]int{}
	// 每个序列的 dropped_rows 单独计（同一行可能在多个序列里各计一次）。
	groupDropped := map[string]int{}
	text := textColumns(table.Rows, len(table.Header))
	for colIdx, colName := range table.Header {
		if skip[colIdx] || text[colIdx] {
			continue // 纯文本列（备注/说明）不是序列
		}
		sid, basis := series.ResolveColumn(colName, table.Hint, overrides)
		rule := ruleFor(sid)
		var rows []parse.Observation
		for _, row := range table.Rows {
			obsDate, ok := clean.ParseDate(row[dateIdx], "")
			if !ok {
				groupDropped[sid]++
				continue
			}
			value, ok := clean.ParseNumber(row[colIdx])
			if !ok {
				groupDropped[sid]++ // 数值缺失：丢弃该单元格，不补 0
				continue
			}
			rel, err := rule.ReleaseTime(obsDate)
			if err != nil {
				continue
			}
			if releaseIdx >= 0 {
				if explicit, ok := parseExplicitRelease(row[releaseIdx]); ok {
					rel = explicit
				}
			}
			obs := parse.Observation{
				SeriesID:    sid,
				ObsDate:     obsDate.Format("2006-01-02"),
				Value:       value,
				ReleaseTime: rel.Format(time.RFC3339),
				Source:      sourceName(row, sourceIdx, table.Hint),
				Unit:        series.Unit(sid),
				ReleaseRule: rule.Describe(),
			}
			if idx, ok := seen[sid+obs.ObsDate]; ok {
				rows[idx] = obs
				continue
			}
			seen[sid+obs.ObsDate] = len(rows)
			rows = append(rows, obs)
		}
		if len(rows) == 0 {
			continue
		}
		result.groups = append(result.groups, observationGroup{
			SeriesID:     sid,
			ReleaseRule:  rule.Describe(),
			MappingBasis: basis,
			Rows:         rows,
			Dropped:      groupDropped[sid],
		})
	}
	return result, nil
}

// textColumns 判断哪些列是纯文本列（备注/说明/来源），不应展开为序列。
//
// 判定：该列**没有任何**可解析数值时才算文本列。这样「备注」不会被当成 custom 序列，
// 而缺失较多的指标列（少量有效值）仍会被保留——缺失的语义由逐行清洗负责，不是列级判定。
func textColumns(rows [][]string, width int) []bool {
	out := make([]bool, width)
	for col := 0; col < width; col++ {
		hasNumeric := false
		for _, row := range rows {
			if col >= len(row) {
				continue
			}
			if _, ok := clean.ParseNumber(row[col]); ok {
				hasNumeric = true
				break
			}
		}
		out[col] = !hasNumeric
	}
	return out
}

func ruleFor(seriesID string) pit.Rule {
	return pit.DefaultRule(seriesID)
}

// parseExplicitRelease 解析文件/响应里的发布列。
//
// 带时区后缀的按原样；不带时区的按来源默认时区 +08:00 解释——
// 文件里的 "18:00:00" 是北京时间，不是 UTC（标成 Z 会让数据提前 8 小时可用）。
func parseExplicitRelease(raw string) (time.Time, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, false
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t, true
	}
	shanghai := time.FixedZone("+08:00", 8*3600)
	for _, layout := range []string{"2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02"} {
		if t, err := time.ParseInLocation(layout, raw, shanghai); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func sourceName(row []string, idx int, hint string) string {
	if idx >= 0 && idx < len(row) {
		if v := strings.TrimSpace(row[idx]); v != "" {
			return v
		}
	}
	return "inbox:" + hint
}

// extractDocuments 识别语料形态（标题+正文）。
func extractDocuments(table Table) []parse.Document {
	titleName, titleIdx := findColumn(table.Header, titleColumns)
	bodyName, bodyIdx := findColumn(table.Header, bodyColumns)
	if titleIdx < 0 || bodyIdx < 0 {
		return nil
	}
	_ = titleName
	_ = bodyName
	_, timeIdx := findColumn(table.Header, docTimeColumns)
	_, sourceIdx := findColumn(table.Header, sourceColumns)
	_, urlIdx := findColumn(table.Header, urlColumns)
	_, docIDIdx := findColumn(table.Header, docIDColumns)

	var out []parse.Document
	for _, row := range table.Rows {
		title := strings.TrimSpace(row[titleIdx])
		body := strings.TrimSpace(row[bodyIdx])
		if title == "" && body == "" {
			continue
		}
		publish := time.Now().Format(time.RFC3339)
		if timeIdx >= 0 {
			if t, ok := parseExplicitRelease(row[timeIdx]); ok {
				publish = t.Format(time.RFC3339)
			}
		}
		var urlPtr *string
		if urlIdx >= 0 && strings.TrimSpace(row[urlIdx]) != "" {
			u := strings.TrimSpace(row[urlIdx])
			urlPtr = &u
		}
		docID := ""
		if docIDIdx >= 0 {
			docID = strings.TrimSpace(row[docIDIdx])
		}
		if docID == "" {
			docID = parse.DocID(urlPtr, title, publish)
		}
		source := "inbox:" + table.Hint
		if sourceIdx >= 0 && strings.TrimSpace(row[sourceIdx]) != "" {
			source = strings.TrimSpace(row[sourceIdx])
		}
		var pubPtr *string
		pitGrade := "unverified_publish_time"
		if publish != "" {
			p := publish
			pubPtr = &p
			pitGrade = "strict"
		}
		out = append(out, parse.Document{
			DocID:       docID,
			PublishTime: pubPtr,
			PitGrade:    pitGrade,
			Source:      source,
			Title:       title,
			Body:        body,
			URL:         urlPtr,
			Hash:        clean.ContentHash(title, body),
		})
	}
	return out
}
