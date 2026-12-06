// Package service 实现 collector 的全部 JSON-RPC 方法。
//
// 方法归属：sources.list / sources.probe /
// sources.health / collect.run / inbox.ingest / events.poll + initialize /
// shutdown / ping。
package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"sync"
	"time"

	"cbr-maw/services/collector/internal/crawl"
	"cbr-maw/services/collector/internal/fetch"
	"cbr-maw/services/collector/internal/logx"
	"cbr-maw/services/collector/internal/rpc"
	"cbr-maw/services/collector/internal/series"
	"cbr-maw/services/collector/internal/sources"
	"cbr-maw/services/collector/internal/uds"
)

// Version 是 collector sidecar 版本（构建期可由 -ldflags 注入）。
var Version = "0.0.1"

// ContractVersion 是实现的契约版本。
const ContractVersion = "2.0.0"

// SchemaVersion 是本实现的 schema 版本。
const SchemaVersion = 3

// 能力清单。
var capabilities = []string{
	"sources.list", "sources.probe", "sources.health",
	"collect.run", "inbox.ingest", "events.poll",
	"crawl.fetch", "crawl.transform", "crawl.batch",
	"initialize", "shutdown", "ping",
}

// Service 是 collector 的运行时状态与业务实现。
type Service struct {
	logger *logx.Logger

	mu       sync.Mutex
	ready    bool
	stopping bool

	workspace    string
	dataHome     string
	resourceHome string
	repoRoot     string

	ledger        *sources.Ledger
	client        *fetch.Client
	udsClient     *uds.Client
	crawlEngine   *crawl.Engine
	allowLoopback bool

	// 运行期健康状态，按 source_id 索引。
	health map[string]*sourceHealth
	// 事件环形缓冲（v1 轮询）。
	events []Event
	// 当前任务进度。
	jobs map[string]*jobState

	stopCh chan struct{}
}

type sourceHealth struct {
	LastSuccessAt *string `json:"last_success_at"`
	CoverageStart *string `json:"coverage_start"`
	CoverageEnd   *string `json:"coverage_end"`
	FailureReason *string `json:"failure_reason"`
	State         string  `json:"state"`
}

type jobState struct {
	ID       string
	SourceID string
	Total    int
	Written  int
}

// Event 是 events.poll 的事件项（契约 CollectEvent）。
type Event struct {
	TS      string         `json:"ts"`
	Type    string         `json:"type"`
	JobID   string         `json:"job_id"`
	Payload map[string]any `json:"payload"`
}

// New 构造 Service。
func New(logger *logx.Logger, repoRoot string) *Service {
	return &Service{
		logger:   logger,
		repoRoot: repoRoot,
		health:   map[string]*sourceHealth{},
		jobs:     map[string]*jobState{},
		stopCh:   make(chan struct{}),
	}
}

// Register 把全部方法注册到 RPC server。
func (s *Service) Register(srv *rpc.Server) {
	srv.Register("initialize", s.handleInitialize)
	srv.Register("shutdown", s.handleShutdown)
	srv.Register("ping", s.handlePing)
	srv.Register("sources.list", s.handleSourcesList)
	srv.Register("sources.probe", s.handleSourcesProbe)
	srv.Register("sources.health", s.handleSourcesHealth)
	srv.Register("collect.run", s.handleCollectRun)
	srv.Register("inbox.ingest", s.handleInboxIngest)
	srv.Register("events.poll", s.handleEventsPoll)
	srv.Register("crawl.fetch", s.handleCrawlFetch)
	srv.Register("crawl.transform", s.handleCrawlTransform)
	srv.Register("crawl.batch", s.handleCrawlBatch)
}

// StopCh 供 main 在 shutdown 后退出。
func (s *Service) StopCh() <-chan struct{} { return s.stopCh }

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

type initializeParams struct {
	ContractVersion string   `json:"contract_version"`
	ClientVersion   string   `json:"client_version"`
	Workspace       string   `json:"workspace"`
	DataHome        string   `json:"data_home"`
	ResourceHome    string   `json:"resource_home"`
	Capabilities    []string `json:"capabilities"`
	RustUDSPath     string   `json:"rust_uds_path"`
	IPCAuthToken    string   `json:"ipc_auth_token"`
}

func (s *Service) handleInitialize(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	var p initializeParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("initialize 参数解析失败", "")
	}
	for name, value := range map[string]string{
		"contract_version": p.ContractVersion,
		"client_version":   p.ClientVersion,
		"workspace":        p.Workspace,
		"data_home":        p.DataHome,
		"resource_home":    p.ResourceHome,
	} {
		if value == "" {
			return nil, rpc.ErrInvalidParams("缺少必填字段 "+name, name)
		}
	}
	if p.ContractVersion != ContractVersion {
		return nil, rpc.NewError(rpc.CodeContractMismatch, "契约版本不匹配", "E_CONTRACT_MISMATCH", false, map[string]any{
			"reason":   fmt.Sprintf("客户端契约版本 %s 与 sidecar %s 不匹配", p.ContractVersion, ContractVersion),
			"expected": ContractVersion,
			"actual":   p.ContractVersion,
		})
	}
	s.mu.Lock()
	s.workspace = p.Workspace
	s.dataHome = p.DataHome
	s.resourceHome = p.ResourceHome
	s.mu.Unlock()

	ledger, err := sources.Load(p.DataHome, p.ResourceHome, s.repoRoot)
	if err != nil {
		return nil, rpc.NewError(rpc.CodeInternal, "来源台账加载失败", "E_INTERNAL", false, map[string]any{
			"reason": err.Error(),
		})
	}
	s.mu.Lock()
	s.ledger = ledger
	s.client = fetch.New(ledger.UserAgent,
		time.Duration(ledger.Defaults.TimeoutSeconds)*time.Second,
		ledger.Defaults.Retries,
		time.Duration(ledger.Defaults.MinIntervalSeconds)*time.Second)
	if s.udsClient != nil {
		s.udsClient.Close()
		s.udsClient = nil
	}
	if p.RustUDSPath != "" && p.IPCAuthToken != "" {
		s.udsClient = uds.New(p.RustUDSPath, p.IPCAuthToken, ContractVersion)
	}
	s.crawlEngine = &crawl.Engine{
		HTTP:          s.client,
		Ledger:        ledger,
		UDS:           s.udsClient,
		DataHome:      p.DataHome,
		AllowLoopback: s.allowLoopback,
	}
	s.ready = true
	s.mu.Unlock()

	s.loadHealth()
	s.logger.Info("initialize 完成", map[string]any{
		"contract_version": ContractVersion,
		"ledger":           ledger.LoadedFrom,
		"sources":          len(ledger.Sources),
		"warnings":         ledger.Warnings,
	})
	return map[string]any{
		"sidecar":          "collector",
		"version":          Version,
		"contract_version": ContractVersion,
		"schema_version":   SchemaVersion,
		"capabilities":     capabilities,
	}, nil
}

func (s *Service) handleShutdown(_ *string, _ json.RawMessage) (any, *rpc.Error) {
	s.mu.Lock()
	s.stopping = true
	udsCli := s.udsClient
	s.udsClient = nil
	s.mu.Unlock()
	if udsCli != nil {
		udsCli.Close()
	}
	s.persistHealth()
	select {
	case <-s.stopCh:
	default:
		close(s.stopCh)
	}
	s.logger.Info("shutdown 已受理", nil)
	return map[string]any{"stopped": true}, nil
}

func (s *Service) handlePing(_ *string, _ json.RawMessage) (any, *rpc.Error) {
	return map[string]any{
		"pong":        true,
		"server_time": time.Now().Format(time.RFC3339),
	}, nil
}

// requireReady 校验握手状态。
func (s *Service) requireReady() *rpc.Error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ready {
		return rpc.NewError(rpc.CodeNotInitialized, "未握手", "E_NOT_INITIALIZED", false, map[string]any{
			"reason": "收到业务方法前必须先完成 initialize 握手",
		})
	}
	return nil
}

// ---------------------------------------------------------------------------
// sources.list / sources.probe / sources.health
// ---------------------------------------------------------------------------

type sourcesListParams struct {
	IncludeDisabled *bool `json:"include_disabled"`
}

func (s *Service) handleSourcesList(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p sourcesListParams
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, rpc.ErrInvalidParams("sources.list 参数解析失败", "")
		}
	}
	include := false
	if p.IncludeDisabled != nil {
		include = *p.IncludeDisabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entries := s.ledger.List(include)
	for i := range entries {
		if h, ok := s.health[entries[i].ID]; ok {
			entries[i].Reachability = h.State
			entries[i].LastSuccessAt = h.LastSuccessAt
			entries[i].LastError = h.FailureReason
		} else {
			// 从未探测：如实标为 toVerify，而不是谎报 reachable/unreachable。
			entries[i].Reachability = "toVerify"
		}
	}
	return map[string]any{"sources": entries}, nil
}

type probeParams struct {
	SourceID string `json:"source_id"`
	TimeoutS *int   `json:"timeout_s"`
}

// ProbeResult 是 sources.probe 响应体。
type ProbeResult struct {
	SourceID string `json:"source_id"`
	State    string `json:"state"`
	Detail   struct {
		Reason     string `json:"reason"`
		CheckedAt  string `json:"checked_at"`
		HTTPStatus *int   `json:"http_status"`
		LatencyMS  *int   `json:"latency_ms"`
	} `json:"detail"`
}

func (s *Service) handleSourcesProbe(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p probeParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("sources.probe 参数解析失败", "")
	}
	if p.SourceID == "" {
		return nil, rpc.ErrInvalidParams("缺少 source_id", "source_id")
	}
	if p.TimeoutS != nil && (*p.TimeoutS < 1 || *p.TimeoutS > 300) {
		return nil, rpc.ErrInvalidParams("timeout_s 必须在 1..300 之间", "timeout_s")
	}
	s.mu.Lock()
	src, ok := s.ledger.Get(p.SourceID)
	client := s.client
	defaults := s.ledger.Defaults
	s.mu.Unlock()
	if !ok {
		return nil, rpc.ErrInvalidParams("未知来源 "+p.SourceID, "source_id")
	}
	timeout := defaults.TimeoutSeconds
	if p.TimeoutS != nil {
		timeout = *p.TimeoutS
	}
	result := s.probe(src, time.Duration(timeout)*time.Second, client)
	s.recordProbe(p.SourceID, result)
	return result, nil
}

// probe 只探测连通性/认证态/反爬/频率限制，不解析也不落盘数据。
func (s *Service) probe(src *sources.Source, timeout time.Duration, client *fetch.Client) ProbeResult {
	checkedAt := time.Now().Format(time.RFC3339)
	result := ProbeResult{SourceID: src.ID, State: string(sources.StateUnreachable)}
	result.Detail.CheckedAt = checkedAt

	if !src.Enabled || src.Tier == "t4NotAllowed" {
		result.State = string(sources.StateRestricted)
		result.Detail.Reason = "来源未启用或属于不可自动抓取档（t4NotAllowed）"
		return result
	}
	rawURL, _ := src.Params["url"].(string)
	if rawURL == "" {
		result.State = string(sources.StateUnreachable)
		result.Detail.Reason = "来源未配置 URL"
		return result
	}
	query := buildQuery(src.Params)
	headers := buildHeaders(src.Params)
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	// 探测用独立短超时客户端，避免复用长超时。
	probeClient := *client
	probeClient.HTTP = &http.Client{Timeout: timeout}
	start := time.Now()
	resp, err := probeClient.Probe(ctx, rawURL, query, headers)
	latency := int(time.Since(start).Milliseconds())
	result.Detail.LatencyMS = &latency
	if err != nil {
		var rate *fetch.ErrRateLimited
		if asRateLimited(err, &rate) {
			result.State = string(sources.StateRestricted)
			result.Detail.Reason = fmt.Sprintf("被限流：建议 %d 秒后重试", rate.RetryAfter)
			return result
		}
		result.State = string(sources.StateUnreachable)
		result.Detail.Reason = "网络不可达：" + truncate(err.Error(), 160)
		return result
	}
	status := resp.StatusCode
	result.Detail.HTTPStatus = &status
	switch {
	case status >= 200 && status < 300:
		result.State = string(sources.StateReachable)
		result.Detail.Reason = "端点可访问"
	case status == 401:
		result.State = string(sources.StateNeedAuth)
		result.Detail.Reason = "端点返回 401，需配置凭证"
	case status == 403:
		result.State = string(sources.StateNeedLogin)
		result.Detail.Reason = "端点返回 403，疑似需要登录态或反爬拦截"
	case status == 429:
		result.State = string(sources.StateRestricted)
		result.Detail.Reason = "端点返回 429，触发频率限制"
	case status == 451:
		result.State = string(sources.StateRestricted)
		result.Detail.Reason = "端点返回 451，内容因政策不可达"
	case status >= 300 && status < 400:
		result.State = string(sources.StateNeedLogin)
		result.Detail.Reason = fmt.Sprintf("端点返回 %d 跳转，疑似跳转登录页", status)
	default:
		result.State = string(sources.StateUnreachable)
		result.Detail.Reason = fmt.Sprintf("端点返回异常状态 %d", status)
	}
	return result
}

func asRateLimited(err error, out **fetch.ErrRateLimited) bool {
	if e, ok := err.(*fetch.ErrRateLimited); ok {
		*out = e
		return true
	}
	return false
}

type healthEntry struct {
	SourceID      string  `json:"source_id"`
	LastSuccessAt *string `json:"last_success_at"`
	Stale         bool    `json:"stale"`
	CoverageStart *string `json:"coverage_start"`
	CoverageEnd   *string `json:"coverage_end"`
	FailureReason *string `json:"failure_reason"`
	State         string  `json:"state"`
	// 数据新鲜度：按最新可用观测日判定，不是抓取时刻。
	Freshness    string                `json:"freshness"`
	Dependencies []dependencyFreshness `json:"dependencies"`
}

func (s *Service) handleSourcesHealth(_ *string, _ json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	p := scanPanel(intermediateDir(s.dataHome))
	entries := make([]healthEntry, 0, len(s.ledger.Sources))
	for i := range s.ledger.Sources {
		src := &s.ledger.Sources[i]
		h, ok := s.health[src.ID]
		if !ok {
			reason := "尚未探测/抓取"
			h = &sourceHealth{State: string(sources.StateUnknown), FailureReason: &reason}
		}
		threshold := s.ledger.Defaults.StaleThresholdDays
		if srcIsMonthly(src) {
			threshold = s.ledger.Defaults.MonthlyStaleThresholdDays
		}
		stale := true
		if h.LastSuccessAt != nil {
			if ts, err := time.Parse(time.RFC3339, *h.LastSuccessAt); err == nil {
				stale = now.Sub(ts) > time.Duration(threshold)*24*time.Hour
			}
		}
		deps := dependenciesFor(src, p, now)
		freshness := ""
		for _, dep := range deps {
			if freshness == "" {
				freshness = dep.Freshness
				continue
			}
			freshness = worstFreshness(freshness, dep.Freshness)
		}
		if freshness == "" {
			// 文本类来源（RSS/语料）没有数值依赖序列，新鲜度由 last_success_at 的 stale 表达。
			freshness = freshnessUnknown
		}
		entries = append(entries, healthEntry{
			SourceID:      src.ID,
			LastSuccessAt: h.LastSuccessAt,
			Stale:         stale,
			CoverageStart: h.CoverageStart,
			CoverageEnd:   h.CoverageEnd,
			FailureReason: h.FailureReason,
			State:         h.State,
			Freshness:     freshness,
			Dependencies:  deps,
		})
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].SourceID < entries[j].SourceID })
	return map[string]any{"entries": entries}, nil
}

func srcIsMonthly(src *sources.Source) bool {
	for _, sid := range src.Series {
		if series.IsMonthly(sid) {
			return true
		}
	}
	return false
}

func (s *Service) recordProbe(sourceID string, result ProbeResult) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.health[sourceID]
	if !ok {
		h = &sourceHealth{}
		s.health[sourceID] = h
	}
	h.State = result.State
	if result.State != string(sources.StateReachable) {
		reason := result.Detail.Reason
		h.FailureReason = &reason
	} else {
		h.FailureReason = nil
	}
	s.persistHealthLocked()
}

// ---------------------------------------------------------------------------
// collect.run
// ---------------------------------------------------------------------------

