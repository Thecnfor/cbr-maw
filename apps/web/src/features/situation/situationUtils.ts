export const DIM_ORDER = ['equity', 'bond', 'credit', 'fx', 'crossborder', 'global'] as const;

export type DimKey = (typeof DIM_ORDER)[number];

export const DIM_LABEL: Record<string, string> = {
  equity: '股票市场',
  bond: '债券与资金面',
  credit: '信用溢价',
  fx: '人民币汇率',
  crossborder: '跨境资金',
  global: '全球传导',
};

export const DIM_SHORT_LABEL: Record<string, string> = {
  equity: '股票',
  bond: '债券',
  credit: '信用',
  fx: '汇率',
  crossborder: '跨境',
  global: '全球',
};

export const MODE_LABEL: Record<string, string> = {
  collaborative: '三方协同分析',
  independent: '三方独立对照',
  single: '单视角基准',
};

export interface RiskDisplayMeta {
  short: string;
  label: string;
  badgeVariant: 'green' | 'default' | 'purple' | 'orange' | 'destructive';
}

export function getRiskMeta(level: string | null | undefined): RiskDisplayMeta {
  switch (level) {
    case 'low':
      return { short: '平稳', label: '整体运行平稳', badgeVariant: 'green' };
    case 'medium':
    case 'moderate':
      return { short: '温和', label: '波动温和，保持关注', badgeVariant: 'default' };
    case 'elevated':
    case 'high':
      return { short: '预警', label: '多市场压力明显上升', badgeVariant: 'purple' };
    case 'severe':
    case 'critical':
      return { short: '高危', label: '多个市场明显承压', badgeVariant: 'orange' };
    default:
      return { short: level || '未知', label: '等待评估', badgeVariant: 'default' };
  }
}

export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return '尚未运行';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '尚未运行';
  const min = Math.round((Date.now() - ts) / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

export function fmtTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso.slice(0, 16);
  return dt.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** 维度值可能是 0–1 的标准化压力，也可能是 0–100 的分位；统一到 0–100。 */
export function toScore(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value <= 1 ? value * 100 : value));
}

export function parseDimRecord(raw: unknown): Record<string, number> {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      out[key] = item;
    } else if (
      item &&
      typeof item === 'object' &&
      typeof (item as { value?: unknown }).value === 'number' &&
      Number.isFinite((item as { value: number }).value)
    ) {
      out[key] = (item as { value: number }).value;
    }
  }
  return out;
}

export interface HistoryPoint {
  date: string;
  cfsi: number | null;
  dims: Record<string, number>;
}

export function normalizeHistoryRows(rows: Array<Record<string, unknown>>): HistoryPoint[] {
  const out: HistoryPoint[] = [];
  for (const row of rows) {
    const rawDate = row.as_of ?? row.date;
    if (typeof rawDate !== 'string' || !rawDate) continue;
    const rawCfsi = row.cfsi;
    const cfsi = typeof rawCfsi === 'number' && Number.isFinite(rawCfsi) ? rawCfsi : null;
    const dims = parseDimRecord(row.dims);
    out.push({
      date: rawDate.slice(0, 10),
      cfsi,
      dims,
    });
  }
  return out;
}

export type TimeWindow = '7d' | '30d' | '90d' | 'all';

export function sliceByWindow(points: HistoryPoint[], windowKey: TimeWindow): HistoryPoint[] {
  if (windowKey === 'all') return points;
  const limit = windowKey === '7d' ? 7 : windowKey === '30d' ? 30 : 90;
  return points.slice(-limit);
}
