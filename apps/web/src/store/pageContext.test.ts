import { describe, expect, it } from 'vitest';
import { SPACE_META, SPACES } from '../lib/spaces';
import { composeViewContext } from './pageContext';

/**
 * 全空间 ViewContext 覆盖门禁（harness-redesign §10.2）。
 *
 * `composeViewContext` 是 Copilot 与 Cmd+K 共用的结构视图组装器：
 * 每个登记空间都必须产出合法上下文（route / resources / selection / actions），
 * 且动作列表非空——漏登记即测试失败，防止新增空间时忘接 ViewContext。
 */
describe('composeViewContext · full-space coverage gate', () => {
  it('covers every registered space with a valid context and non-empty actions', () => {
    for (const id of SPACES) {
      const ctx = composeViewContext(
        { space: id, title: SPACE_META[id].label, facts: [] },
        { resources: [`space://${id}`] },
        '2024-08-05',
      );
      expect(ctx.space).toBe(id);
      expect(ctx.route).toBe(`/${id}`);
      expect(ctx.as_of).toBe('2024-08-05');
      expect(ctx.resources).toEqual([`space://${id}`]);
      expect(ctx.selection).toBeNull();
      expect(ctx.actions.length).toBeGreaterThan(0);
      expect(ctx.actions).toContain(`ui.navigate.${id}`);
    }
  });

  it('keeps the brainstorm space registered in the shared space table', () => {
    expect(SPACES).toContain('brainstorm');
    expect(SPACE_META.brainstorm.label).toBe('群聊');
  });

  it('passes visible_range through when a view registers it', () => {
    const ctx = composeViewContext(
      { space: 'situation', title: '态势', facts: [] },
      { visible_range: { start: '2024-01-01', end: '2024-08-05' } },
      '2024-08-05',
    );
    expect(ctx.visible_range).toEqual({ start: '2024-01-01', end: '2024-08-05' });
  });
});