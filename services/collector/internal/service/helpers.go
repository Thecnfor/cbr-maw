package service

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"cbr-maw/services/collector/internal/parse"
	"cbr-maw/services/collector/internal/series"
	"cbr-maw/services/collector/internal/sources"
)

func (s *Service) healthPath() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.healthPathLocked()
}

func (s *Service) healthPathLocked() string {
	if s.dataHome == "" {
		return ""
	}
	return filepath.Join(s.dataHome, "state", "collector_health.json")
}

func (s *Service) loadHealth() {
	path := s.healthPath()
	if path == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var stored map[string]*sourceHealth
	if err := json.Unmarshal(raw, &stored); err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range stored {
		s.health[k] = v
	}
}

func (s *Service) persistHealth() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.persistHealthLocked()
}

func (s *Service) persistHealthLocked() {
	path := s.healthPathLocked()
	if path == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return
	}
	raw, err := json.MarshalIndent(s.health, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(path, raw, 0o644)
}

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------

func parseRange(r *collectRange) (*time.Time, *time.Time) {
	if r == nil {
		return nil, nil
	}
	var start, end *time.Time
	if r.Start != nil && *r.Start != "" {
		if t, err := time.Parse("2006-01-02", *r.Start); err == nil {
			start = &t
		}
	}
	if r.End != nil && *r.End != "" {
		if t, err := time.Parse("2006-01-02", *r.End); err == nil {
			end = &t
		}
	}
	return start, end
}

func filterRange(obs []parse.Observation, start, end *time.Time) []parse.Observation {
	if start == nil && end == nil {
		return obs
	}
	out := make([]parse.Observation, 0, len(obs))
	for _, o := range obs {
		t, err := time.Parse("2006-01-02", o.ObsDate)
		if err != nil {
			continue
		}
		if start != nil && t.Before(*start) {
			continue
		}
		if end != nil && t.After(*end) {
			continue
		}
		out = append(out, o)
	}
	return out
}

func buildQuery(params map[string]any) url.Values {
	values := url.Values{}
	raw, ok := params["query"].(map[string]any)
	if !ok {
		return values
	}
	for k, v := range raw {
		values.Set(k, fmt.Sprint(v))
	}
	return values
}

func buildHeaders(params map[string]any) map[string]string {
	out := map[string]string{}
	raw, ok := params["headers"].(map[string]any)
	if !ok {
		return out
	}
	for k, v := range raw {
		out[k] = fmt.Sprint(v)
	}
	return out
}

func parseConfig(src *sources.Source) parse.Config {
	p := src.Params
	cfg := parse.Config{
		RowsPath:    p["rows_path"],
		RowSplit:    stringParam(p, "row_split"),
		DateField:   p["date_field"],
		ValueField:  p["value_field"],
		DateColumn:  stringParam(p, "date_column"),
		ValueColumn: stringParam(p, "value_column"),
		DateFormat:  stringParam(p, "date_format"),
		Sep:         stringParam(p, "sep"),
		SkipRows:    intParam(p, "skiprows"),
		Limit:       intParam(p, "limit"),
		Encoding:    stringParam(p, "encoding"),
		SourceName:  sourceNameOf(src),
	}
	if scale, ok := p["value_scale"].(float64); ok {
		cfg.ValueScale = scale
	}
	return cfg
}

func stringParam(p map[string]any, key string) string {
	if v, ok := p[key].(string); ok {
		return v
	}
	return ""
}

func intParam(p map[string]any, key string) int {
	switch v := p[key].(type) {
	case float64:
		return int(v)
	case int:
		return v
	}
	return 0
}

func sourceNameOf(src *sources.Source) string {
	if name, ok := src.Params["source"].(string); ok && name != "" {
		return name
	}
	return src.ID
}

func canonicalSeriesIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		out = append(out, series.Canonical(id))
	}
	return out
}

func toAny[T any](items []T) []any {
	out := make([]any, len(items))
	for i, item := range items {
		out[i] = item
	}
	return out
}

func firstOrNil(paths []string) *string {
	if len(paths) == 0 {
		return nil
	}
	return &paths[0]
}

func totalRows(evs []collectEvidence) int {
	total := 0
	for _, ev := range evs {
		total += ev.Rows
	}
	return total
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func truncate(s string, n int) string {
	runes := []rune(s)
	if len(runes) <= n {
		return s
	}
	return string(runes[:n]) + "…"
}

// intermediateDir 返回规范化中间文件目录（data_home/intermediate）。
func intermediateDir(dataHome string) string {
	return filepath.Join(dataHome, "intermediate")
}

// inboxDir 返回投喂箱目录。workspace 是 DuckDB 文件路径，不能作为父目录。
func inboxDir(dataHome string) string {
	return filepath.Join(dataHome, "inbox")
}

// HTTPStatusOf 便于测试断言。
func HTTPStatusOf(r *ProbeResult) int {
	if r.Detail.HTTPStatus == nil {
		return 0
	}
	return *r.Detail.HTTPStatus
}
