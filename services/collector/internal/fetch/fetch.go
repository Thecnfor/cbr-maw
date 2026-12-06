// Package fetch 实现 HTTP 取数：统一 User-Agent、串行低频、重试退避、
// 遵守 Retry-After，并把响应归一化为观测行 / 文档行。
//
// 所有抓取都返回来源证据（HTTP 状态 / 响应哈希 / 请求 URL / 抓取时间），
// 无证据的数值不进入下游。
package fetch

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ErrRateLimited 表示被限流；RetryAfter 是服务端建议等待秒数。
type ErrRateLimited struct {
	RetryAfter int
	URL        string
}

func (e *ErrRateLimited) Error() string {
	return fmt.Sprintf("被限流（Retry-After=%ds）：%s", e.RetryAfter, e.URL)
}

// ErrUnreachable 表示网络层不可达。
type ErrUnreachable struct {
	URL string
	Err error
}

func (e *ErrUnreachable) Error() string { return fmt.Sprintf("不可达 %s: %v", e.URL, e.Err) }
func (e *ErrUnreachable) Unwrap() error { return e.Err }

// Response 是一次成功 HTTP 取数的结果。
type Response struct {
	URL        string
	StatusCode int
	Body       []byte
	FetchedAt  time.Time
	LatencyMS  int
	Header     http.Header
}

// ErrPermissionDenied 表示 SSRF 内网地址或非 http(s) 协议被拦截。
type ErrPermissionDenied struct {
	URL    string
	Reason string
}

func (e *ErrPermissionDenied) Error() string {
	return fmt.Sprintf("拦截抓取 %s: %s", e.URL, e.Reason)
}

// defaultMaxBodyBytes 是单次响应的安全读取上限，防止超大响应耗尽内存。
const defaultMaxBodyBytes int64 = 32 << 20

// ErrBodyTooLarge 表示响应体超过安全读取上限。
type ErrBodyTooLarge struct {
	URL   string
	Limit int64
}

func (e *ErrBodyTooLarge) Error() string {
	return fmt.Sprintf("响应体超过安全上限 %d 字节：%s", e.Limit, e.URL)
}

// Client 是带每主域名节流的 HTTP 取数器。
type Client struct {
	HTTP           *http.Client
	UserAgent      string
	Retries        int
	MinInterval    time.Duration
	BlockPrivateIP bool

	mu        sync.Mutex
	last      time.Time
	hostLast  map[string]time.Time
	jitterRng *rand.Rand
}

// New 构造取数器。默认阻断内网与环回地址，需本地回环目标时显式设置 BlockPrivateIP=false。
func New(userAgent string, timeout time.Duration, retries int, minInterval time.Duration) *Client {
	c := &Client{
		UserAgent:      userAgent,
		Retries:        retries,
		MinInterval:    minInterval,
		BlockPrivateIP: true,
		hostLast:       map[string]time.Time{},
		jitterRng:      rand.New(rand.NewSource(time.Now().UnixNano())),
	}
	c.HTTP = c.newHTTPClient(timeout)
	return c
}

// newHTTPClient 构造带 SSRF 守卫的 HTTP 客户端：重定向逐跳校验，DNS 解析结果在拨号前复核。
func (c *Client) newHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: newGuardedTransport(&c.BlockPrivateIP),
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("重定向次数超过上限 10")
			}
			if _, err := ValidateExternalURL(req.URL.String(), !c.BlockPrivateIP); err != nil {
				return err
			}
			return nil
		},
	}
}

// newGuardedTransport 在 DNS 解析后、建立连接前校验真实 IP，
// 阻断 DNS 重绑定以及解析到内网的域名。
func newGuardedTransport(blockPrivate *bool) *http.Transport {
	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	return &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          16,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   15 * time.Second,
		ExpectContinueTimeout: time.Second,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			block := blockPrivate != nil && *blockPrivate
			var lastErr error
			for _, ip := range ips {
				if block && isBlockedIP(ip.IP) {
					return nil, &ErrPermissionDenied{URL: host, Reason: "DNS 解析到内网或环回地址"}
				}
				conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.IP.String(), port))
				if dialErr == nil {
					return conn, nil
				}
				lastErr = dialErr
			}
			if lastErr == nil {
				lastErr = fmt.Errorf("域名 %s 无可连接地址", host)
			}
			return nil, lastErr
		},
	}
}

func isBlockedIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

// ValidateExternalURL 校验目标 URL 仅允许 http/https，且禁止内网/环回地址（SSRF 防线）。
func ValidateExternalURL(rawURL string, allowLoopback bool) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, &ErrPermissionDenied{URL: rawURL, Reason: "URL 语法非法"}
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, &ErrPermissionDenied{URL: rawURL, Reason: fmt.Sprintf("仅允许 http/https 协议，收到 %q", u.Scheme)}
	}
	host := strings.ToLower(u.Hostname())
	if host == "" {
		return nil, &ErrPermissionDenied{URL: rawURL, Reason: "URL 缺少主机名"}
	}
	if !allowLoopback && (host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal")) {
		return nil, &ErrPermissionDenied{URL: rawURL, Reason: "禁止访问本机或内网保留域名"}
	}
	if ip := net.ParseIP(host); ip != nil {
		if !allowLoopback && isBlockedIP(ip) {
			return nil, &ErrPermissionDenied{URL: rawURL, Reason: "禁止访问内网或环回 IP 地址"}
		}
	}
	return u, nil
}

// Probe 只探测连通性/认证态/频率限制：发 GET 但**只读前 4KB 即关闭**，
// 不下载整份数据（sources.probe 契约要求「不抓数据」）。
func (c *Client) Probe(ctx context.Context, rawURL string, query url.Values, headers map[string]string) (*Response, error) {
	return c.doGet(ctx, rawURL, query, headers, 4096)
}

// Get 发起一次 GET，自动重试网络错误与 5xx，并遵守 Retry-After。
func (c *Client) Get(ctx context.Context, rawURL string, query url.Values, headers map[string]string) (*Response, error) {
	return c.doGet(ctx, rawURL, query, headers, 0)
}

// doGet 是 Get/Probe 的共同实现；maxBytes>0 时只读前 maxBytes 字节。
func (c *Client) doGet(ctx context.Context, rawURL string, query url.Values, headers map[string]string, maxBytes int64) (*Response, error) {
	u, err := ValidateExternalURL(rawURL, !c.BlockPrivateIP)
	if err != nil {
		return nil, err
	}
	full := rawURL
	if len(query) > 0 {
		full = rawURL + "?" + query.Encode()
	}
	var lastErr error
	for attempt := 0; attempt <= c.Retries; attempt++ {
		c.throttleHost(u.Hostname())
		start := time.Now()
		resp, err := c.do(ctx, full, headers)
		if err != nil {
			lastErr = &ErrUnreachable{URL: full, Err: err}
			if ctx.Err() != nil {
				return nil, lastErr
			}
			sleepBackoff(ctx, attempt)
			continue
		}
		var body []byte
		var readErr error
		if maxBytes > 0 {
			body, readErr = io.ReadAll(io.LimitReader(resp.Body, maxBytes))
		} else {
			body, readErr = io.ReadAll(io.LimitReader(resp.Body, defaultMaxBodyBytes+1))
		}
		resp.Body.Close()
		latency := int(time.Since(start).Milliseconds())
		if readErr != nil {
			lastErr = &ErrUnreachable{URL: full, Err: readErr}
			sleepBackoff(ctx, attempt)
			continue
		}
		if maxBytes <= 0 && int64(len(body)) > defaultMaxBodyBytes {
			return nil, &ErrBodyTooLarge{URL: full, Limit: defaultMaxBodyBytes}
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusServiceUnavailable {
			retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"))
			if retryAfter <= 0 {
				retryAfter = int(time.Second.Seconds()) * (attempt + 1)
			}
			return nil, &ErrRateLimited{RetryAfter: retryAfter, URL: full}
		}
		if resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("上游 %d：%s", resp.StatusCode, full)
			sleepBackoff(ctx, attempt)
			continue
		}
		return &Response{
			URL:        full,
			StatusCode: resp.StatusCode,
			Body:       body,
			FetchedAt:  time.Now(),
			LatencyMS:  latency,
			Header:     resp.Header,
		}, nil
	}
	if lastErr == nil {
		lastErr = errors.New("未知网络错误")
	}
	return nil, lastErr
}

func (c *Client) do(ctx context.Context, full string, headers map[string]string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, full, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", c.UserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return c.HTTP.Do(req)
}

func (c *Client) throttleHost(host string) {
	if c.MinInterval <= 0 {
		return
	}
	host = strings.ToLower(host)
	c.mu.Lock()
	if c.hostLast == nil {
		c.hostLast = map[string]time.Time{}
	}
	prev := c.hostLast[host]
	var wait time.Duration
	if !prev.IsZero() {
		jitter := time.Duration(0)
		if c.jitterRng != nil {
			jitter = time.Duration(c.jitterRng.Intn(250)) * time.Millisecond
		}
		wait = (c.MinInterval + jitter) - time.Since(prev)
	}
	c.mu.Unlock()
	if wait > 0 {
		time.Sleep(wait)
	}
	c.mu.Lock()
	c.hostLast[host] = time.Now()
	c.last = time.Now()
	c.mu.Unlock()
}

func sleepBackoff(ctx context.Context, attempt int) {
	delay := time.Duration(attempt+1) * time.Second
	select {
	case <-time.After(delay):
	case <-ctx.Done():
	}
}

func parseRetryAfter(raw string) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if secs, err := strconv.Atoi(raw); err == nil {
		return secs
	}
	if ts, err := http.ParseTime(raw); err == nil {
		if d := time.Until(ts); d > 0 {
			return int(d.Seconds())
		}
	}
	return 0
}
