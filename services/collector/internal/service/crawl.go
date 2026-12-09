package service

import (
	"context"
	"encoding/json"
	"time"

	"cbr-maw/services/collector/internal/crawl"
	"cbr-maw/services/collector/internal/rpc"
)

func (s *Service) handleCrawlFetch(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p crawl.FetchParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("crawl.fetch 参数解析失败", "")
	}
	if p.URL == "" {
		return nil, rpc.ErrInvalidParams("缺少必填字段 url", "url")
	}
	s.mu.Lock()
	eng := s.crawlEngine
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return eng.Fetch(ctx, p)
}

func (s *Service) handleCrawlTransform(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p crawl.TransformParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("crawl.transform 参数解析失败", "")
	}
	if p.RawPath == "" || p.FetchedAt == "" || p.InputKind == "" {
		return nil, rpc.ErrInvalidParams("crawl.transform 缺少必填字段", "")
	}
	// 浏览器捕获必须有来源 URL；本地附件允许空 URL，由提取层生成 upload:// 稳定身份。
	if p.InputKind != "local_file" && p.URL == "" {
		return nil, rpc.ErrInvalidParams("crawl.transform 缺少必填字段 url", "url")
	}
	s.mu.Lock()
	eng := s.crawlEngine
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return eng.Transform(ctx, p)
}

func (s *Service) handleCrawlBatch(_ *string, raw json.RawMessage) (any, *rpc.Error) {
	if err := s.requireReady(); err != nil {
		return nil, err
	}
	var p crawl.BatchParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, rpc.ErrInvalidParams("crawl.batch 参数解析失败", "")
	}
	if p.JobID == "" {
		return nil, rpc.ErrInvalidParams("缺少必填字段 job_id", "job_id")
	}
	s.mu.Lock()
	eng := s.crawlEngine
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	return eng.Batch(ctx, p)
}
