import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ThreadStore } from './thread-store.js';

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-threads-'));
}

describe('thread store', () => {
  it('appends and reads records per thread file', async () => {
    const home = tmpHome();
    const store = new ThreadStore(home);
    await store.append('s1', 'th_a', { ts: 't1', kind: 'user', summary: 'hello' });
    await store.append('s1', 'th_a', { ts: 't2', kind: 'assistant', summary: 'hi' });
    const records = await store.read('s1', 'th_a');
    expect(records.map((r) => r.kind)).toEqual(['user', 'assistant']);

    const file = path.join(home, 'agent/sessions/s1/threads/th_a.jsonl');
    expect(fs.existsSync(file)).toBe(true);
    // 物理分片：另一个 thread 不会混进同一文件。
    const other = path.join(home, 'agent/sessions/s1/threads/th_b.jsonl');
    expect(fs.existsSync(other)).toBe(false);
  });

  it('truncates a corrupted trailing line instead of failing', async () => {
    const home = tmpHome();
    const store = new ThreadStore(home);
    await store.append('s1', 'th_a', { ts: 't1', kind: 'user', summary: 'ok' });
    const file = path.join(home, 'agent/sessions/s1/threads/th_a.jsonl');
    fs.appendFileSync(file, '{"ts":"t2","kind":"assistant","summ', 'utf8');

    const records = await store.read('s1', 'th_a');
    expect(records).toHaveLength(1);
    // 截断后文件应只剩完整行，后续追加不会再踩坏。
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(() => JSON.parse(raw.trim())).not.toThrow();
  });

  it('serialises concurrent appends without interleaving lines', async () => {
    const home = tmpHome();
    const store = new ThreadStore(home);
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.append('s1', 'th_a', { ts: `t${i}`, kind: 'tool_result', summary: `r${i}` }),
      ),
    );
    const records = await store.read('s1', 'th_a');
    expect(records).toHaveLength(30);
  });

  it('rejects oversized records and forces handle usage', async () => {
    const home = tmpHome();
    const store = new ThreadStore(home);
    await expect(
      store.append('s1', 'th_a', {
        ts: 't',
        kind: 'assistant',
        summary: 'x'.repeat(20_000),
      }),
    ).rejects.toThrow(/句柄/);
  });

  it('finds the last checkpoint for resume', async () => {
    const home = tmpHome();
    const store = new ThreadStore(home);
    await store.append('s1', 'th_a', { ts: 't1', kind: 'checkpoint', summary: 'cp1' });
    await store.append('s1', 'th_a', { ts: 't2', kind: 'user', summary: 'u' });
    await store.append('s1', 'th_a', { ts: 't3', kind: 'checkpoint', summary: 'cp2' });
    const cp = await store.lastCheckpoint('s1', 'th_a');
    expect(cp?.summary).toBe('cp2');
  });
});
