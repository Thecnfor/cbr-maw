import { describe, expect, it } from 'vitest';
import { embeddingModeFromStats } from './system.js';

describe('embeddingModeFromStats', () => {
  it('reports the kernel embedding state instead of assuming fallback', () => {
    expect(embeddingModeFromStats({ embedding_ready: true })).toBe('fastembed');
    expect(embeddingModeFromStats({ embedding_ready: false, embedding_error: 'model missing' })).toBe(
      'fts_fallback',
    );
  });

  it('distinguishes unavailable stats from a confirmed fallback', () => {
    expect(embeddingModeFromStats(null)).toBe('unknown');
    expect(embeddingModeFromStats({})).toBe('unknown');
  });
});
