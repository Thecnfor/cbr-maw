import { describe, expect, it } from 'vitest';
import { checkNumericRef, parseRef, validateCatalogComponent } from './index.js';

describe('a2ui-catalog', () => {
  it('accepts whitelisted MetricCard with valid props', () => {
    const res = validateCatalogComponent('MetricCard', { label: 'CFSI', value: 1.24 });
    expect(res.ok).toBe(true);
  });

  it('rejects unregistered component fail-closed', () => {
    const res = validateCatalogComponent('ArbitraryHtmlScript', {});
    expect(res.ok).toBe(false);
  });
});

describe('numeric ref enforcement (LLM 不产数值)', () => {
  it('parses ref("ev_xxx") handles', () => {
    expect(parseRef('ref("ev_abc")')).toBe('ev_abc');
    expect(parseRef("ref('ev_abc.field')")).toBe('ev_abc.field');
    expect(parseRef('ev_abc')).toBeNull();
  });

  it('accepts a ref as a valid numeric field', () => {
    expect(checkNumericRef('ref("ev_1")')).toEqual({ status: 'ok', evidenceId: 'ev_1' });
  });

  it('rejects literal numbers', () => {
    const res = checkNumericRef(1.24);
    expect(res.status).toBe('literal_violation');
  });

  it('rejects unverified literal text', () => {
    expect(checkNumericRef('约 1.2').status).toBe('literal_violation');
  });

  it('treats an unclosed ref during streaming as pending, not a violation', () => {
    expect(checkNumericRef('ref("ev_01', true)).toEqual({ status: 'streaming_pending' });
    // 非流式下未闭合 ref 仍按违规处理（不允许落盘残缺引用）。
    expect(checkNumericRef('ref("ev_01', false).status).toBe('literal_violation');
  });
});
