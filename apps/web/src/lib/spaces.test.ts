import { describe, expect, it } from 'vitest';
import { SPACES, isSpace } from './spaces';

describe('spaces', () => {
  it('八个工作空间都已登记', () => {
    expect(SPACES).toHaveLength(8);
  });

  it('只接受白名单内的路径段', () => {
    expect(isSpace('ai')).toBe(true);
    expect(isSpace('situation')).toBe(true);
    expect(isSpace('investigation')).toBe(true);
    expect(isSpace('brainstorm')).toBe(true);
    expect(isSpace('doctor')).toBe(true);
    expect(isSpace('settings')).toBe(true);
    expect(isSpace('monitor')).toBe(false);
    expect(isSpace('unknown')).toBe(false);
    expect(isSpace('')).toBe(false);
    expect(isSpace(undefined)).toBe(false);
  });
});
