import { describe, expect, it } from 'vitest';
import { DOMAIN_TOOL_META, DOMAIN_TOOL_NAMES, searchDomainTools } from './domain-tools.js';

describe('domain tools', () => {
  it('exposes exactly the 9 deterministic tools from tools.json', () => {
    expect(DOMAIN_TOOL_NAMES).toEqual([
      'risk_measure',
      'systemic_risk',
      'capital_flow',
      'funding_cost',
      'scenario',
      'forecast',
      'knowledge_search',
      'dimension_dispersion',
      'capital_linkage',
    ]);
    expect(DOMAIN_TOOL_META.every((t) => t.riskLevel === 'L0')).toBe(true);
  });

  it('ranks exact name matches first', () => {
    const hits = searchDomainTools('risk_measure', 3);
    expect(hits[0]).toBe('risk_measure');
  });

  it('matches by description keywords', () => {
    expect(searchDomainTools('VaR', 3)).toContain('risk_measure');
    expect(searchDomainTools('联动', 3)).toContain('capital_linkage');
  });

  it('returns nothing for unrelated queries', () => {
    expect(searchDomainTools('完全无关的词', 5)).toEqual([]);
  });
});
