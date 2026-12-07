package service

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"time"

	"cbr-maw/services/collector/internal/evidence"
	"cbr-maw/services/collector/internal/fetch"
	"cbr-maw/services/collector/internal/inbox"
	"cbr-maw/services/collector/internal/output"
	"cbr-maw/services/collector/internal/parse"
	"cbr-maw/services/collector/internal/pit"
	"cbr-maw/services/collector/internal/rpc"
	"cbr-maw/services/collector/internal/series"
	"cbr-maw/services/collector/internal/sources"
)

type collectParams struct {
	SourceID string        `json:"source_id"`
	Range    *collectRange `json:"range"`
	DryRun   *bool         `json:"dry_run"`
}

type collectRange struct {
	Start *string `json:"start"`
	End   *string `json:"end"`
}

// CollectResult 是 collect.run 响应体。
type CollectResult struct {
	JobID        string            `json:"job_id"`
	Status       string            `json:"status"`
	WrittenFiles []string          `json:"written_files"`
	Evidence     []collectEvidence `json:"evidence"`
	BackupUsed   *string           `json:"backup_used,omitempty"`
	Reason       *string           `json:"reason,omitempty"`
	// CoverageStart/End 来自本次真实观测行（不是抓取时刻）。
	CoverageStart *string `json:"coverage_start,omitempty"`
	CoverageEnd   *string `json:"coverage_end,omitempty"`
}

type collectEvidence struct {
	EvidenceID      string  `json:"evidence_id"`
	SourceID        string  `json:"source_id"`
	SeriesID        string  `json:"series_id"`
	Rows            int     `json:"rows"`
	ReleaseTimeRule string  `json:"release_time_rule"`
	File            *string `json:"file"`
	HTTPStatus      *int    `json:"http_status,omitempty"`
	ResponseSHA256  string  `json:"response_sha256,omitempty"`
	RequestURL      string  `json:"request_url,omitempty"`
	FetchedAt       string  `json:"fetched_at,omitempty"`
}

func (s *Service) handleCollectRun(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p collectParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("collect.run 参数解析失败", "")
	}
	if p.SourceID == "" {
		return nil, rpc.ErrInvalidParams("缺少 source_id", "source_id")
	}
	s.mu.Lock()
	src, ok := s.ledger.Get(p.SourceID)
	ledger := s.ledger
	dataHome := s.dataHome
	s.mu.Unlock()
	if !ok {
		return nil, rpc.ErrInvalidParams("未知来源 "+p.SourceID, "source_id")
	}
	if !src.Enabled {
		return nil, rpc.NewError(rpc.CodeSourceUnavailable, "来源不可用", "E_SOURCE_UNAVAILABLE", false, map[string]any{
			"reason": "来源已停用（enabled=false）", "source_id": src.ID,
		})
	}
	if src.Tier == "t4NotAllowed" || src.Tier == "t3Terminal" {
		return nil, rpc.NewError(rpc.CodeNotAuthorized, "来源需授权", "E_NOT_AUTHORIZED", false, map[string]any{
			"reason": "该来源为 " + src.Tier + " 档，需用户先在设置页配置凭证或改用公开源", "source_id": src.ID,
		})
	}

	start, end := parseRange(p.Range)
	dryRun := p.DryRun != nil && *p.DryRun
	jobID := "job_" + time.Now().Format("20060102_150405")

	s.mu.Lock()
	s.jobs[jobID] = &jobState{ID: jobID, SourceID: src.ID}
	s.mu.Unlock()
	s.emit(jobID, "started", map[string]any{"source_id": src.ID, "dry_run": dryRun})

	attempts := append([]*sources.Source{src}, ledger.Backups(src.ID)...)
	var lastErr error
	var lastRPC *rpc.Error
	for i, attempt := range attempts {
		result, err := s.collectOne(attempt, start, end, dryRun, jobID, dataHome)
		if err == nil {
			if i > 0 {
				result.BackupUsed = &attempt.ID
				s.emit(jobID, "fallback", map[string]any{
					"primary": src.ID, "backup": attempt.ID, "reason": truncate(errText(lastErr), 160),
				})
				s.logger.Warn("主源失败已切备源", map[string]any{"primary": src.ID, "backup": attempt.ID})
			}
			s.emit(jobID, "succeeded", map[string]any{
				"rows": totalRows(result.Evidence), "written_files": result.WrittenFiles,
			})
			s.markCollectSuccess(attempt.ID, result)
			return result, nil
		}
		lastErr = err
		lastRPC = toRPCError(err, attempt.ID)
		if i+1 < len(attempts) {
			s.emit(jobID, "progress", map[string]any{
				"source_id": attempt.ID, "status": "failed", "reason": truncate(errText(err), 160),
			})
		}
	}
	s.emit(jobID, "failed", map[string]any{"source_id": src.ID, "reason": truncate(errText(lastErr), 160)})
	s.markCollectFailure(src.ID, lastRPC)
	return nil, lastRPC
}

// collectOne 抓取单个来源并落中间文件。
func (s *Service) collectOne(src *sources.Source, start, end *time.Time, dryRun bool, jobID, dataHome string) (*CollectResult, error) {
	rawURL, _ := src.Params["url"].(string)
	if rawURL == "" {
		return nil, fmt.Errorf("来源 %s 未配置 URL", src.ID)
	}
	query := buildQuery(src.Params)
	headers := buildHeaders(src.Params)
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	resp, err := s.client.Get(ctx, rawURL, query, headers)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		return nil, &authError{status: resp.StatusCode, sourceID: src.ID}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("上游返回 %d", resp.StatusCode)
	}
	cfg := parseConfig(src)
	seriesIDs := canonicalSeriesIDs(src.Series)
	if src.Kind == "json_feed" {
		return s.writeJSONFeed(src, resp, seriesIDs, dryRun, jobID, dataHome)
	}
	if src.Kind == "html_list" {
		return s.writeHTMLList(src, resp, seriesIDs, dryRun, jobID, dataHome)
	}
	if src.Documents || src.Kind == "rss" {
		return s.writeRSS(src, resp, seriesIDs, dryRun, jobID, dataHome)
	}
	var rows []parse.RawRow
	switch src.Kind {
	case "http_json":
		rows, err = parse.ParseJSONRows(resp.Body, cfg)
	case "http_csv":
		rows, err = parse.ParseCSVRows(resp.Body, cfg)
	default:
		err = fmt.Errorf("来源 %s 的 kind 不受支持: %s", src.ID, src.Kind)
	}
	if err != nil {
		return nil, err
	}
	if len(seriesIDs) == 0 {
		return nil, fmt.Errorf("来源 %s 未声明 series", src.ID)
	}
	evidenceID := evidence.EvidenceID("collect.run", Version, evidence.SHA256String(src.ID+"|"+jobID))
	responseHash := evidence.SHA256Hex(resp.Body)

	result := &CollectResult{JobID: jobID, Status: "ok", WrittenFiles: []string{}, Evidence: []collectEvidence{}}
	for _, sid := range seriesIDs {
		rule := pit.RuleFromParams(sid, src.ReleaseLagDays, src.PublishHour, src.PublishMinute, src.TZOffset)
		obs, dropped := parse.Normalize(rows, sid, series.Unit(sid), sourceNameOf(src), evidenceID, cfg.DateFormat, cfg.ValueScale, rule.ReleaseTime, rule.Describe())
		obs = filterRange(obs, start, end)
		if len(obs) == 0 {
			continue
		}
		var written *string
		if !dryRun {
			path, err := output.WriteNDJSON(intermediateDir(dataHome), sid+".ndjson", toAny(obs))
			if err != nil {
				return nil, err
			}
			written = &path
			result.WrittenFiles = append(result.WrittenFiles, path)
		}
		trackCoverage(obs, &result.CoverageStart, &result.CoverageEnd)
		status := resp.StatusCode
		result.Evidence = append(result.Evidence, collectEvidence{
			EvidenceID:      evidenceID,
			SourceID:        src.ID,
			SeriesID:        sid,
			Rows:            len(obs),
			ReleaseTimeRule: rule.Describe(),
			File:            written,
			HTTPStatus:      &status,
			ResponseSHA256:  responseHash,
			RequestURL:      resp.URL,
			FetchedAt:       resp.FetchedAt.Format(time.RFC3339),
		})
		s.logger.Info("抓取完成", map[string]any{
			"source_id": src.ID, "series_id": sid, "rows": len(obs), "dropped": dropped,
			"http_status": status, "response_sha256": responseHash,
		})
	}
	if len(result.Evidence) == 0 {
		result.Status = "skipped"
		reason := "区间内无可用观测（缺失 ≠ 零值，未做填充）"
		result.Reason = &reason
	}
	return result, nil
}

// trackCoverage 用真实观测日期维护覆盖期（min/max）。
func trackCoverage(obs []parse.Observation, start, end **string) {
	for _, o := range obs {
		if *start == nil || o.ObsDate < **start {
			v := o.ObsDate
			*start = &v
		}
		if *end == nil || o.ObsDate > **end {
			v := o.ObsDate
			*end = &v
		}
	}
}

func (s *Service) writeRSS(src *sources.Source, resp *fetch.Response, seriesIDs []string, dryRun bool, jobID, dataHome string) (*CollectResult, error) {
	cfg := parseConfig(src)
	docs, err := parse.ParseRSS(resp.Body, sourceNameOf(src), cfg.Limit)
	if err != nil {
		return nil, err
	}
	evidenceID := evidence.EvidenceID("collect.run", Version, evidence.SHA256String(src.ID+"|"+jobID))
	for i := range docs {
		docs[i].EvidenceID = evidenceID
	}
	result := &CollectResult{JobID: jobID, Status: "ok", WrittenFiles: []string{}, Evidence: []collectEvidence{}}
	if len(docs) == 0 {
		result.Status = "skipped"
		reason := "RSS 无条目"
		result.Reason = &reason
		return result, nil
	}
	if !dryRun {
		path, err := output.WriteNDJSON(intermediateDir(dataHome), src.ID+".documents.ndjson", toAny(docs))
		if err != nil {
			return nil, err
		}
		result.WrittenFiles = append(result.WrittenFiles, path)
	}
	status := resp.StatusCode
	result.Evidence = append(result.Evidence, collectEvidence{
		EvidenceID:      evidenceID,
		SourceID:        src.ID,
		SeriesID:        "documents." + src.ID,
		Rows:            len(docs),
		ReleaseTimeRule: "publish_time 取自 RSS 条目发布时间",
		File:            firstOrNil(result.WrittenFiles),
		HTTPStatus:      &status,
		ResponseSHA256:  evidence.SHA256Hex(resp.Body),
		RequestURL:      resp.URL,
		FetchedAt:       resp.FetchedAt.Format(time.RFC3339),
	})
	return result, nil
}

type authError struct {
	status   int
	sourceID string
}

func (e *authError) Error() string {
	return fmt.Sprintf("来源 %s 返回 %d，需授权或登录", e.sourceID, e.status)
}

func toRPCError(err error, sourceID string) *rpc.Error {
	if err == nil {
		return nil
	}
	if ae, ok := err.(*authError); ok {
		return rpc.NewError(rpc.CodeNotAuthorized, "来源需授权", "E_NOT_AUTHORIZED", false, map[string]any{
			"reason":    "端点返回 " + fmt.Sprint(ae.status) + "，需在设置页配置凭证或登录后重试",
			"source_id": ae.sourceID,
		})
	}
	if rate, ok := err.(*fetch.ErrRateLimited); ok {
		return rpc.NewError(rpc.CodeRateLimited, "被限流", "E_RATE_LIMITED", true, map[string]any{
			"reason": "上游限流，建议稍后重试", "source_id": sourceID, "retry_after_seconds": rate.RetryAfter,
		})
	}
	var unreachable *fetch.ErrUnreachable
	if ok := asUnreachable(err, &unreachable); ok {
		return rpc.NewError(rpc.CodeSourceUnavailable, "来源不可达", "E_SOURCE_UNAVAILABLE", true, map[string]any{
			"reason": truncate(unreachable.Error(), 200), "source_id": sourceID,
		})
	}
	return rpc.NewError(rpc.CodeSourceUnavailable, "来源不可用", "E_SOURCE_UNAVAILABLE", true, map[string]any{
		"reason": truncate(err.Error(), 200), "source_id": sourceID,
	})
}

func asUnreachable(err error, out **fetch.ErrUnreachable) bool {
	for err != nil {
		if e, ok := err.(*fetch.ErrUnreachable); ok {
			*out = e
			return true
		}
		type unwrapper interface{ Unwrap() error }
		if u, ok := err.(unwrapper); ok {
			err = u.Unwrap()
			continue
		}
		return false
	}
	return false
}

func (s *Service) markCollectSuccess(sourceID string, result *CollectResult) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.health[sourceID]
	if !ok {
		h = &sourceHealth{}
		s.health[sourceID] = h
	}
	now := time.Now().Format(time.RFC3339)
	h.LastSuccessAt = &now
	h.State = string(sources.StateReachable)
	h.FailureReason = nil
	if result != nil {
		start, end := coverageOf(result)
		if start != nil {
			h.CoverageStart = start
		}
		if end != nil {
			h.CoverageEnd = end
		}
	}
	s.persistHealthLocked()
}

func (s *Service) markCollectFailure(sourceID string, rpcErr *rpc.Error) {
	if rpcErr == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.health[sourceID]
	if !ok {
		h = &sourceHealth{}
		s.health[sourceID] = h
	}
	reason := rpcErr.Message
	if rpcErr.Data != nil {
		if r, ok := rpcErr.Data.Detail["reason"].(string); ok && r != "" {
			reason = r
		}
		h.State = mapKindToState(rpcErr.Data.Kind)
	}
	h.FailureReason = &reason
	s.persistHealthLocked()
}

func mapKindToState(kind string) string {
	switch kind {
	case "E_NOT_AUTHORIZED":
		return string(sources.StateNeedAuth)
	case "E_RATE_LIMITED":
		return string(sources.StateRestricted)
	default:
		return string(sources.StateUnreachable)
	}
}

func coverageOf(result *CollectResult) (*string, *string) {
	if result == nil {
		return nil, nil
	}
	return result.CoverageStart, result.CoverageEnd
}

// ---------------------------------------------------------------------------
// inbox.ingest
// ---------------------------------------------------------------------------

type inboxParams struct {
	Path           string  `json:"path"`
	DeclaredSource *string `json:"declared_source"`
	AsOf           *string `json:"as_of"`
	// Overrides：列名 → 序列 ID 的人工纠正。
	// 列名自动映射命中率有限（同义词、缩写、双语表头），
	// 没有覆盖机制时用户只能改源文件重传。
	Overrides map[string]string `json:"overrides"`
}

func (s *Service) handleInboxIngest(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p inboxParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("inbox.ingest 参数解析失败", "")
	}
	if p.Path == "" {
		return nil, rpc.ErrInvalidParams("缺少 path", "path")
	}
	if p.AsOf != nil && *p.AsOf != "" {
		if _, err := time.Parse(time.RFC3339, *p.AsOf); err != nil {
			if _, err := time.Parse("2006-01-02", *p.AsOf); err != nil {
				return nil, rpc.ErrInvalidParams("as_of 必须是 ISO 8601 或 YYYY-MM-DD", "as_of")
			}
		}
	}
	s.mu.Lock()
	dataHome := s.dataHome
	workspace := s.workspace
	s.mu.Unlock()

	declared := ""
	if p.DeclaredSource != nil {
		declared = *p.DeclaredSource
	}
	opts := inbox.Options{
		DeclaredSource:  declared,
		IntermediateDir: intermediateDir(dataHome),
		RejectedDir:     filepath.Join(inboxDir(workspace, dataHome), "rejected"),
		Overrides:       p.Overrides,
		Now:             time.Now(),
	}
	if p.AsOf != nil {
		opts.AsOf = *p.AsOf
	}
	result, err := inbox.Ingest(p.Path, opts)
	if err != nil {
		if missing, ok := err.(*inbox.MissingError); ok {
			return nil, rpc.NewError(rpc.CodeDataMissing, "必需数据缺失", "E_DATA_MISSING", false, map[string]any{
				"reason": missing.Error(),
			})
		}
		return nil, rpc.NewError(rpc.CodeInternal, "投喂箱处理失败", "E_INTERNAL", false, map[string]any{
			"reason": err.Error(),
		})
	}
	s.logger.Info("投喂箱处理完成", map[string]any{
		"batch_id": result.BatchID, "accepted": len(result.Accepted), "rejected": len(result.Rejected),
	})
	return result, nil
}

// ---------------------------------------------------------------------------
// events.poll
// ---------------------------------------------------------------------------

type eventsParams struct {
	JobID *string `json:"job_id"`
}

func (s *Service) handleEventsPoll(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p eventsParams
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, rpc.ErrInvalidParams("events.poll 参数解析失败", "")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Event, 0, len(s.events))
	for _, ev := range s.events {
		if p.JobID != nil && *p.JobID != "" && ev.JobID != *p.JobID {
			continue
		}
		out = append(out, ev)
	}
	return map[string]any{"events": out}, nil
}

func (s *Service) emit(jobID, eventType string, payload map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = append(s.events, Event{
		TS:      time.Now().Format(time.RFC3339),
		Type:    eventType,
		JobID:   jobID,
		Payload: payload,
	})
	if len(s.events) > 500 {
		s.events = s.events[len(s.events)-500:]
	}
	if job, ok := s.jobs[jobID]; ok && eventType == "succeeded" {
		if rows, ok := payload["rows"].(int); ok {
			job.Written = rows
		}
	}
}

// ---------------------------------------------------------------------------
// 健康状态持久化
// ---------------------------------------------------------------------------
