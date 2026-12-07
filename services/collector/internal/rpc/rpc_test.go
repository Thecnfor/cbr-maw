package rpc

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

// TestServeNDJSON 一行一个消息；stdout 只有协议消息。
func TestServeNDJSON(t *testing.T) {
	in := strings.NewReader(`{"jsonrpc":"2.0","id":"1","method":"ping","params":{}}
{"jsonrpc":"2.0","id":"2","method":"nope","params":{}}
not-json
{"jsonrpc":"2.0","id":"3","method":"ping","params":{}}
`)
	out := &bytes.Buffer{}
	srv := NewServer(in, out)
	srv.Register("ping", func(id *string, _ json.RawMessage) (any, *Error) {
		return map[string]any{"pong": true}, nil
	})
	if err := srv.Serve(); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("响应行数 = %d，期望 4：\n%s", len(lines), out.String())
	}
	byID := map[string]Response{}
	var parseErr *Response
	for _, l := range lines {
		var r Response
		if err := json.Unmarshal([]byte(l), &r); err != nil {
			t.Fatal(err)
		}
		if r.ID != nil {
			byID[*r.ID] = r
		} else {
			cp := r
			parseErr = &cp
		}
	}
	if r1, ok := byID["1"]; !ok || r1.ID == nil || *r1.ID != "1" {
		t.Fatalf("id 1 响应缺失或错误: %+v", byID["1"])
	}
	if r2, ok := byID["2"]; !ok || r2.Error == nil || r2.Error.Code != CodeMethodNotFound {
		t.Fatalf("未知方法错误码错误: %+v", byID["2"].Error)
	}
	if parseErr == nil || parseErr.Error == nil || parseErr.Error.Code != CodeParse {
		t.Fatalf("解析错误码错误: %+v", parseErr)
	}
}

// TestErrorShapeMatchesContract 错误对象必须含 kind/retryable/detail.reason。
func TestErrorShapeMatchesContract(t *testing.T) {
	err := ErrInvalidParams("timeout_s 必须在 1..300 之间", "timeout_s")
	raw, marshalErr := json.Marshal(err)
	if marshalErr != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if uerr := json.Unmarshal(raw, &decoded); uerr != nil {
		t.Fatal(uerr)
	}
	data := decoded["data"].(map[string]any)
	if data["kind"] != "E_INVALID_PARAMS" || data["retryable"] != false {
		t.Fatalf("错误结构错误: %s", raw)
	}
	detail := data["detail"].(map[string]any)
	if detail["reason"] == "" || detail["field"] != "timeout_s" {
		t.Fatalf("detail 错误: %s", raw)
	}
}
