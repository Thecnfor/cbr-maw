import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ReplayMissError,
  recordingChannel,
  replayChannel,
  TrajectoryRecorder,
  TrajectoryReplayer,
} from './trajectory.js';

describe('trajectory record & replay', () => {
  it('records and replays deterministic outputs with zero live calls', async () => {
    const recorder = new TrajectoryRecorder();
    const rec = recordingChannel(recorder);
    let liveCalls = 0;

    const a = await rec.run('llm', { prompt: 'q1' }, async () => {
      liveCalls++;
      return { text: 'answer-1' };
    });
    const b = await rec.run('tool', { tool: 'risk_measure', as_of: '2020-03-20' }, async () => {
      liveCalls++;
      return { value: 1.2 };
    });
    expect(liveCalls).toBe(2);

    // 离线重放：不得触发任何 live 调用。
    const replay = replayChannel(new TrajectoryReplayer(recorder.all()));
    expect(await replay.run('llm', { prompt: 'q1' })).toEqual(a);
    expect(await replay.run('tool', { tool: 'risk_measure', as_of: '2020-03-20' })).toEqual(b);
  });

  it('distinguishes repeated identical inputs by call sequence', async () => {
    const recorder = new TrajectoryRecorder();
    recorder.record('jev', { q: 'same' }, { choice: 'a' });
    recorder.record('jev', { q: 'same' }, { choice: 'b' });
    const replayer = new TrajectoryReplayer(recorder.all());
    expect(replayer.replay('jev', { q: 'same' })).toEqual({ choice: 'a' });
    expect(replayer.replay('jev', { q: 'same' })).toEqual({ choice: 'b' });
  });

  it('fails loudly on a replay miss instead of fabricating output', () => {
    const replayer = new TrajectoryReplayer([]);
    expect(() => replayer.replay('llm', { prompt: 'never-recorded' })).toThrow(ReplayMissError);
  });

  it('persists to JSONL and reloads from disk', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-traj-'));
    const file = path.join(dir, 'run.jsonl');
    const recorder = new TrajectoryRecorder({ filePath: file });
    recorder.record('tool', { x: 1 }, { y: 2 });

    const replayer = TrajectoryReplayer.fromFile(file);
    expect(replayer.size).toBe(1);
    expect(replayer.replay('tool', { x: 1 })).toEqual({ y: 2 });
  });

  it('is stable to object key order in the input hash', () => {
    const recorder = new TrajectoryRecorder();
    recorder.record('llm', { a: 1, b: 2 }, { ok: true });
    const replayer = new TrajectoryReplayer(recorder.all());
    // 键顺序不同仍应命中同一录制。
    expect(replayer.replay('llm', { b: 2, a: 1 })).toEqual({ ok: true });
  });
});
