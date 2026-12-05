import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  composeOrderViolations,
  loadRegistry,
  PromptVariableMissing,
} from './registry.js';

const PROMPTS_DIR = path.resolve(import.meta.dirname, '../../../../configs/prompts');

describe('prompt registry', () => {
  const registry = loadRegistry(PROMPTS_DIR);

  it('loads every declared prompt', () => {
    expect(registry.prompts.size).toBeGreaterThanOrEqual(11);
    expect(registry.prompts.has('r0_regulator')).toBe(true);
    expect(registry.prompts.has('suggest')).toBe(true);
  });

  it('declares variables exactly matching the fragments', () => {
    for (const id of registry.prompts.keys()) {
      const manifest = registry.prompts.get(id);
      expect(manifest).toBeDefined();
      const found = registry.declaredVariables(id);
      expect(found).toEqual([...(manifest?.variables ?? [])].sort());
    }
  });

  it('keeps compose order base -> domain -> role -> task -> output', () => {
    for (const manifest of registry.prompts.values()) {
      expect(composeOrderViolations(manifest.compose)).toEqual([]);
    }
  });

  it('renders every variable for r0_regulator', () => {
    const out = registry.compose('r0_regulator', {
      objective: '监管目标',
      focus: '外溢',
      info_permissions: 'market.cn_equity',
      tool_permissions: 'risk_measure',
      thresholds: '{}',
      decision_loss_weights: '{}',
      forbidden_actions: '无',
      output_style: '克制',
    });
    expect(out).toContain('监管目标');
    expect(out).not.toContain('{{');
    expect(out).toContain('时点纪律');
    expect(out).toContain('claim JSON schema');
  });

  it('throws PromptVariableMissing instead of silently blanking a variable', () => {
    expect(() => registry.compose('r0_regulator', { objective: 'x' })).toThrow(PromptVariableMissing);
  });

  it('composes prompts with no variables without needing vars', () => {
    const out = registry.compose('suggest');
    expect(out).toContain('3 个最值得继续追问的问题');
  });
});
