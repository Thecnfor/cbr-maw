package spool

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestAtomicWriteReplacesExistingBundle(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "bundle.jsonl")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := atomicWrite(dest, []byte("new")); err != nil {
		t.Fatalf("atomicWrite could not replace existing destination on %s: %v", runtime.GOOS, err)
	}

	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "new" {
		t.Fatalf("destination = %q, want new", got)
	}
	if _, err := os.Stat(dest + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("temporary file remains after replace: %v", err)
	}
}
