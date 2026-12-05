import { describe, expect, it } from 'vitest';
import { buildCommandTable, requiresApproval, riskRank } from './commands';

const table = buildCommandTable({
  spaces: [
    { id: 'situation', label: '市场态势' },
    { id: 'investigation', label: '协同研判' },
  ],
});

describe('unified command table', () => {
  it('generates a navigate command per space plus fixed actions', () => {
    const ids = table.map((c) => c.id);
    expect(ids).toContain('ui.navigate.situation');
    expect(ids).toContain('ui.navigate.investigation');
    expect(ids).toContain('ui.new_investigation');
  });

  it('tags every command with a risk level', () => {
    for (const c of table) {
      expect(['L0', 'L1', 'L2']).toContain(c.risk);
    }
  });

  it('marks write and external actions as requiring approval', () => {
    const byId = Object.fromEntries(table.map((c) => [c.id, c]));
    expect(requiresApproval(byId['ui.navigate.situation'])).toBe(false);
    expect(requiresApproval(byId['ui.new_investigation'])).toBe(true);
    expect(requiresApproval(byId['ui.trigger_collect'])).toBe(true);
  });

  it('ranks risk levels L0 < L1 < L2', () => {
    expect(riskRank('L0')).toBeLessThan(riskRank('L1'));
    expect(riskRank('L1')).toBeLessThan(riskRank('L2'));
  });
});
