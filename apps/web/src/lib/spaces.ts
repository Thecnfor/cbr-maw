/**
 * 工作空间是导航的第一等公民：路径、侧栏、命令面板共用这一份定义。
 *
 * 侧栏只有三段：
 * - 分析：态势 → 研判 → 研究
 * - 知识：资料库
 * - 系统：诊断 → 设置
 *
 * AI 工作台固定在侧栏顶部，不参与分组，避免同一入口出现两次。
 * hint 只用于折叠态的提示和命令面板，不铺在导航行里。
 */
export const SPACES = [
  'ai',
  'situation',
  'investigation',
  'experiments',
  'library',
  'brainstorm',
  'doctor',
  'settings',
] as const;

export type SpaceId = (typeof SPACES)[number];

export type SpaceGroupId = 'analysis' | 'knowledge' | 'system';

export interface SpaceMeta {
  id: SpaceId;
  label: string;
  hint: string;
  group: SpaceGroupId;
}

export const SPACE_META: Record<SpaceId, SpaceMeta> = {
  ai: { id: 'ai', label: 'AI 工作台', hint: '会话与记忆', group: 'analysis' },
  situation: { id: 'situation', label: '态势', hint: '风险快照', group: 'analysis' },
  investigation: { id: 'investigation', label: '研判', hint: '协同研判', group: 'analysis' },
  experiments: { id: 'experiments', label: '研究', hint: '实验与回测', group: 'analysis' },
  library: { id: 'library', label: '资料库', hint: '来源与文档', group: 'knowledge' },
  brainstorm: { id: 'brainstorm', label: '群聊', hint: '头脑风暴沙箱', group: 'knowledge' },
  doctor: { id: 'doctor', label: '诊断', hint: '运行时检查', group: 'system' },
  settings: { id: 'settings', label: '设置', hint: '偏好与配置', group: 'system' },
};

export const SPACE_GROUPS: ReadonlyArray<{ id: SpaceGroupId; label: string }> = [
  { id: 'analysis', label: '分析' },
  { id: 'knowledge', label: '知识' },
  { id: 'system', label: '系统' },
];

export function isSpace(value: string | undefined): value is SpaceId {
  return typeof value === 'string' && (SPACES as readonly string[]).includes(value);
}
