// Package spool 实现 Go → Rust 原子文件交换区（crawler-architecture.md §5.5.2）。
//
// 所有输出文件均遵循 write .tmp → fsync → rename 原子语义，
// 确保 Rust 侧不会读到半写入的 .bundle.ndjson 或 .blob。
package spool

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"cbr-maw/services/collector/internal/extract"
	"cbr-maw/services/collector/internal/parse"
)

// BundleRecord 是 .bundle.ndjson 的单行记录（按 record_kind 判别）。
type BundleRecord struct {
	RecordKind string                        `json:"record_kind"` // structured_doc | observation
	Doc        *extract.StructuredDocumentV1 `json:"doc,omitempty"`
	Obs        *parse.Observation            `json:"obs,omitempty"`
}

// BatchResult 描述一个已落盘的原子批次。
type BatchResult struct {
	BatchDir     string
	BundlePath   string
	BundleSHA256 string
	DocCount     int
	ObsCount     int
}

// WriteBlob 将原始字节写入 <batchDir>/<rawSHA256>.blob（若已存在则幂等跳过）。
func WriteBlob(batchDir, rawSHA256 string, raw []byte) (string, error) {
	if err := os.MkdirAll(batchDir, 0o755); err != nil {
		return "", err
	}
	dest := filepath.Join(batchDir, rawSHA256+".blob")
	if _, err := os.Stat(dest); err == nil {
		return dest, nil
	}
	if err := atomicWrite(dest, raw); err != nil {
		return "", err
	}
	return dest, nil
}

// WriteBundle 原子写入 batch_001.bundle.ndjson 并返回文件 SHA-256。
func WriteBundle(batchDir, fileName string, records []BundleRecord) (*BatchResult, error) {
	if err := os.MkdirAll(batchDir, 0o755); err != nil {
		return nil, err
	}
	if fileName == "" {
		fileName = "batch_001.bundle.ndjson"
	}
	var payload []byte
	var docs, obs int
	for _, rec := range records {
		line, err := json.Marshal(rec)
		if err != nil {
			return nil, fmt.Errorf("序列化 spool 记录失败: %w", err)
		}
		payload = append(payload, line...)
		payload = append(payload, '\n')
		if rec.RecordKind == "structured_doc" {
			docs++
		} else if rec.RecordKind == "observation" {
			obs++
		}
	}
	dest := filepath.Join(batchDir, fileName)
	if err := atomicWrite(dest, payload); err != nil {
		return nil, err
	}
	sum := sha256.Sum256(payload)
	return &BatchResult{
		BatchDir:     batchDir,
		BundlePath:   dest,
		BundleSHA256: hex.EncodeToString(sum[:]),
		DocCount:     docs,
		ObsCount:     obs,
	}, nil
}

func atomicWrite(dest string, data []byte) error {
	tmp := dest + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dest)
}
