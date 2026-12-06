// Package uds 实现 Go cbr-net → Rust cbr-core 的本地 AF_UNIX UDS 客户端（crawler-architecture.md §5.5）。
//
// 每个新连接首帧必须发送 internal.auth（携带 ipc_auth_token），鉴权通过后方可执行
// crawl.watermarks 与 doc.ingest。
package uds

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"sync"
	"time"

	"cbr-maw/services/collector/internal/rpc"
)

// Watermark 是 Rust 侧返回的增量抓取水位条目。
type Watermark struct {
	CanonicalURL    string  `json:"canonical_url"`
	ETag            *string `json:"etag"`
	LastModified    *string `json:"last_modified"`
	LastContentHash *string `json:"last_content_hash"`
	LastDocID       *string `json:"last_doc_id"`
	LastFetchedAt   string  `json:"last_fetched_at"`
}

// DocIngestReceipt 是 Rust doc.ingest 返回的入库回执。
type DocIngestReceipt struct {
	BatchID               string           `json:"batch_id"`
	AcceptedDocs          []map[string]any `json:"accepted_docs"`
	IngestedObsRows       int              `json:"ingested_obs_rows"`
	MediatoneDatesUpdated []string         `json:"mediatone_dates_updated"`
	RejectedDocs          []map[string]any `json:"rejected_docs"`
	IndexVersion          string           `json:"index_version"`
}

// Client 管理到 Rust cbr-core 的受鉴权本地 UDS 长连接。
type Client struct {
	sockPath        string
	authToken       string
	contractVersion string

	mu     sync.Mutex
	conn   net.Conn
	reader *bufio.Reader
	seq    int64
}

// New 构造 UDS 客户端。
func New(sockPath, authToken, contractVersion string) *Client {
	return &Client{
		sockPath:        sockPath,
		authToken:       authToken,
		contractVersion: contractVersion,
	}
}

// Close 关闭底层连接。
func (c *Client) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn != nil {
		_ = c.conn.Close()
		c.conn = nil
		c.reader = nil
	}
}

func (c *Client) ensureAuthedLocked() error {
	if c.conn != nil {
		return nil
	}
	conn, err := net.DialTimeout("unix", c.sockPath, 5*time.Second)
	if err != nil {
		return fmt.Errorf("连接 Rust UDS (%s) 失败: %w", c.sockPath, err)
	}
	c.conn = conn
	c.reader = bufio.NewReaderSize(conn, 1<<20)

	var authRes struct {
		Authenticated bool `json:"authenticated"`
	}
	if err := c.callLocked("internal.auth", map[string]any{
		"contract_version": c.contractVersion,
		"client":           "collector",
		"ipc_auth_token":   c.authToken,
	}, 10*time.Second, &authRes); err != nil {
		_ = c.conn.Close()
		c.conn = nil
		c.reader = nil
		return fmt.Errorf("UDS internal.auth 鉴权失败: %w", err)
	}
	if !authRes.Authenticated {
		_ = c.conn.Close()
		c.conn = nil
		c.reader = nil
		return fmt.Errorf("UDS internal.auth 返回 authenticated=false")
	}
	return nil
}

func (c *Client) callLocked(method string, params any, timeout time.Duration, out any) error {
	c.seq++
	id := fmt.Sprintf("uds_%d", c.seq)
	req := map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  params,
	}
	wire, err := json.Marshal(req)
	if err != nil {
		return err
	}
	wire = append(wire, '\n')
	_ = c.conn.SetDeadline(time.Now().Add(timeout))
	if _, err := c.conn.Write(wire); err != nil {
		return err
	}
	line, err := c.reader.ReadBytes('\n')
	if err != nil {
		return err
	}
	var resp struct {
		ID     string          `json:"id"`
		Result json.RawMessage `json:"result"`
		Error  *rpc.Error      `json:"error"`
	}
	if err := json.Unmarshal(line, &resp); err != nil {
		return err
	}
	if resp.Error != nil {
		return resp.Error
	}
	if out != nil && len(resp.Result) > 0 {
		return json.Unmarshal(resp.Result, out)
	}
	return nil
}

// Call 发送一个受鉴权的 JSON-RPC 调用；若连接断开则自动重连并重新鉴权一次。
func (c *Client) Call(method string, params any, timeout time.Duration, out any) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.ensureAuthedLocked(); err != nil {
		return err
	}
	if err := c.callLocked(method, params, timeout, out); err != nil {
		if _, isRPC := err.(*rpc.Error); isRPC {
			return err
		}
		// 传输层中断：重置连接重连一次
		if c.conn != nil {
			_ = c.conn.Close()
			c.conn = nil
			c.reader = nil
		}
		if err2 := c.ensureAuthedLocked(); err2 != nil {
			return err
		}
		return c.callLocked(method, params, timeout, out)
	}
	return nil
}

// Watermarks 查询增量抓取水位。
func (c *Client) Watermarks(sourceID string, canonicalURLs []string) ([]Watermark, error) {
	var res struct {
		Watermarks []Watermark `json:"watermarks"`
	}
	params := map[string]any{
		"source_id":      sourceID,
		"canonical_urls": canonicalURLs,
	}
	if err := c.Call("crawl.watermarks", params, 15*time.Second, &res); err != nil {
		return nil, err
	}
	return res.Watermarks, nil
}

// DocIngest 投递原子 Spool 批次到 Rust。
func (c *Client) DocIngest(spoolPath, bundleSHA, blobsDir, retentionTier, idempotencyKey string, cleanupSpool bool) (*DocIngestReceipt, error) {
	var res DocIngestReceipt
	params := map[string]any{
		"spool_path":      spoolPath,
		"bundle_sha256":   bundleSHA,
		"blobs_dir":       blobsDir,
		"retention_tier":  retentionTier,
		"cleanup_spool":   cleanupSpool,
		"idempotency_key": idempotencyKey,
	}
	if err := c.Call("doc.ingest", params, 120*time.Second, &res); err != nil {
		return nil, err
	}
	return &res, nil
}
