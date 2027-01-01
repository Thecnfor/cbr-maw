import { describe, expect, it } from 'vitest';
import {
  authErrorHint,
  conflictKindLabel,
  embeddingModeLabel,
  factorLabel,
  hitlStatusLabel,
  modeLabel,
  resolvedByLabel,
  roleLabel,
  sourceStateMeta,
  stageLabel,
  stageShort,
  subjectActionLabel,
  topologyStatusLabel,
  updateErrorHint,
  workspaceRoleLabel,
} from './labels';

const CJK = /[\u4e00-\u9fff]/;

describe('labels', () => {
  it('阶段标签用中文，未登记阶段不原样输出', () => {
    expect(stageLabel('R2')).toBe('交叉核验');
    expect(stageLabel('HITL')).toBe('人工裁决');
    expect(stageLabel('R9')).toBe('处理中');
    expect(stageLabel('R9')).not.toContain('R9');
    expect(stageLabel('R9', '状态未知')).toBe('状态未知');
    expect(stageShort('R0')).toBe('分析');
    expect(stageShort('R9')).toBeNull();
  });

  it('枚举标签未知值走中性中文兜底', () => {
    expect(modeLabel('collaborative')).toBe('三主体协同');
    expect(modeLabel('weird')).toBe('未知模式');
    expect(roleLabel('regulator')).toBe('监管');
    expect(roleLabel('weird')).toBe('其他主体');
    expect(topologyStatusLabel('running')).toBe('运行中');
    expect(topologyStatusLabel('weird')).toBe('状态未知');
    expect(conflictKindLabel('fact')).toBe('事实分歧');
    expect(conflictKindLabel('weird')).toBe('其他分歧');
    expect(resolvedByLabel('hitl')).toBe('人工裁决');
    expect(resolvedByLabel('weird')).toBe('其他处置');
    expect(factorLabel('semanticPass')).toBe('语义核验');
    expect(factorLabel('weird')).toBe('其他因子');
    expect(subjectActionLabel('Hedge')).toBe('对冲敞口');
    expect(subjectActionLabel('weird')).toBe('其他动作');
    expect(hitlStatusLabel('approved')).toBe('通过并归档');
    expect(hitlStatusLabel('weird')).toBe('已记录');
    expect(embeddingModeLabel('fastembed')).toBe('向量检索');
    expect(embeddingModeLabel('weird')).toBe('状态未知');
    expect(workspaceRoleLabel('owner')).toBe('所有者');
    expect(workspaceRoleLabel('weird')).toBe('成员');
  });

  it('未知值输出均为中文且不包含原始枚举', () => {
    const raw = 'mystery_value';
    const values = [
      stageLabel(raw),
      modeLabel(raw),
      roleLabel(raw),
      topologyStatusLabel(raw),
      conflictKindLabel(raw),
      resolvedByLabel(raw),
      factorLabel(raw),
      subjectActionLabel(raw),
      hitlStatusLabel(raw),
      embeddingModeLabel(raw),
      workspaceRoleLabel(raw),
    ];
    for (const value of values) {
      expect(CJK.test(value)).toBe(true);
      expect(value).not.toContain(raw);
    }
  });

  it('未知来源状态不再误报为需授权', () => {
    expect(sourceStateMeta('reachable')).toEqual({ label: '已获取', tone: 'ok' });
    expect(sourceStateMeta('mystery')).toEqual({ label: '状态未知', tone: 'neutral' });
    expect(sourceStateMeta(undefined).label).toBe('状态未知');
  });

  it('更新失败报错映射为中文人话', () => {
    expect(updateErrorHint('net::ERR_INTERNET_DISCONNECTED')).toContain('网络连接失败');
    expect(updateErrorHint('HttpError: 404 Not Found')).toContain('没有找到可用更新包');
    expect(updateErrorHint('sha512 checksum mismatch')).toContain('校验未通过');
    expect(updateErrorHint('EACCES: permission denied')).toContain('写入权限');
    expect(updateErrorHint('ENOSPC: no space left on device')).toContain('磁盘空间不足');
    expect(updateErrorHint('未找到可用发布版本')).toBe('未找到可用发布版本');
    const generic = updateErrorHint('Something exploded at line 42');
    expect(CJK.test(generic)).toBe(true);
    expect(generic).not.toContain('Something exploded');
  });

  it('登录失败报错映射为中文人话', () => {
    expect(authErrorHint('fetch failed')).toContain('无法连接统一登录中心');
    expect(authErrorHint('invalid_grant')).toContain('登录凭证无效');
    expect(authErrorHint('保存的登录会话已损坏，请重新登录')).toBe('保存的登录会话已损坏，请重新登录');
    const generic = authErrorHint('opaque failure 123');
    expect(CJK.test(generic)).toBe(true);
    expect(generic).not.toContain('opaque failure');
  });
});
