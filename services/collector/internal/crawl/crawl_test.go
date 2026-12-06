package crawl

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"cbr-maw/services/collector/internal/fetch"
)

func TestBatchDiscoveryAnd304(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/list":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<html><body><a href="/a1">公告一</a><a href="/a2">公告二</a></body></html>`))
		case "/a1":
			if r.Header.Get("If-None-Match") == `"v1"` {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", `"v1"`)
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<html><head><title>公告一</title><meta name="PubDate" content="2026-12-06 08:00:00"></head><body><p>正文内容一。</p></body></html>`))
		case "/a2":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<div id="app"></div><script src="app.js"></script>`))
		}
	}))
	defer srv.Close()

	eng := &Engine{
		HTTP:     fetch.New("cbr-test", 5*time.Second, 0, 0),
		DataHome: t.TempDir(),
	}
	eng.HTTP.BlockPrivateIP = false // httptest 运行在 loopback

	// SSRF 测试：BlockPrivateIP=true 时直接拒绝 loopback
	strictEng := &Engine{HTTP: fetch.New("cbr-test", 5*time.Second, 0, 0), DataHome: eng.DataHome}
	_, rpcErr := strictEng.Fetch(context.Background(), FetchParams{URL: srv.URL + "/a1"})
	if rpcErr == nil || rpcErr.Kind() != "E_PERMISSION_DENIED" {
		t.Fatalf("非 loopback 允许模式下必须拦截内网 IP，实际 %+v", rpcErr)
	}

	// 批量抓取发现 /a1 (ok) 与 /a2 (need_render)
	bRes, bErr := eng.Batch(context.Background(), BatchParams{
		JobID:     "job1",
		SeedURLs:  []string{srv.URL + "/list"},
		Discovery: "css_links",
		MaxPages:  10,
		Sink:      "spool_only",
	})
	if bErr != nil {
		t.Fatalf("batch 失败: %+v", bErr)
	}
	if bRes.Fetched != 1 || len(bRes.NeedRenderURLs) != 1 {
		t.Fatalf("batch 统计异常: %+v", bRes)
	}

	// 条件请求 304 验证
	res304, err304 := eng.Fetch(context.Background(), FetchParams{
		URL:  srv.URL + "/a1",
		ETag: `"v1"`,
	})
	if err304 != nil || res304.Status != "not_modified" {
		t.Fatalf("304 应返回 not_modified，实际 res=%+v err=%+v", res304, err304)
	}

	// XHR JSON 合并到 transform
	rawHTML := filepath.Join(t.TempDir(), "dom.html")
	xhrFile := filepath.Join(t.TempDir(), "xhr.json")
	_ = os.WriteFile(rawHTML, []byte(`<html><head><title>XHR 页面</title></head><body><p>页面主体内容超过十个字。</p></body></html>`), 0o644)
	_ = os.WriteFile(xhrFile, []byte(`[{"url":"https://api.example.com/data","json":{"rate":3.14}}]`), 0o644)
	xRes, xErr := eng.Transform(context.Background(), TransformParams{
		InputKind:   "browser_capture",
		URL:         "https://example.com/xhr",
		RawPath:     rawHTML,
		XHRJsonPath: xhrFile,
		FetchedAt:   "2026-12-06T10:00:00Z",
		Sink:        "spool_only",
	})
	if xErr != nil || xRes.Status != "ok" {
		t.Fatalf("transform XHR 失败: res=%+v err=%+v", xRes, xErr)
	}
}
