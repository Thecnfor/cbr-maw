import {
  BookOpen,
  Database,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  LayoutDashboard,
  LineChart,
  Route,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type React from 'react';

/** 资源句柄的解析与人话化；UI 与详情侧栏共用，避免各写一套。 */

export type UriScheme =
  | 'series'
  | 'ev'
  | 'kb'
  | 'mem'
  | 'ws'
  | 'web'
  | 'view'
  | 'run'
  | 'bb'
  | 'wiki'
  | 'brainstorm';

export const SCHEME_META: Record<
  UriScheme,
  { label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  series: { label: '数据序列', icon: LineChart },
  ev: { label: '证据', icon: ShieldCheck },
  kb: { label: '知识片段', icon: FileText },
  mem: { label: '记忆', icon: Database },
  ws: { label: '工作区', icon: FolderOpen },
  web: { label: '网页快照', icon: Globe },
  view: { label: '页面上下文', icon: LayoutDashboard },
  run: { label: '研判记录', icon: Route },
  bb: { label: '共享白板条目', icon: Layers },
  wiki: { label: '专题条目', icon: BookOpen },
  brainstorm: { label: '群聊线程', icon: Users },
};

const SERIES_NAMES: Record<string, string> = {
  'crossborder.flows.northbound_net': '北向资金净流入',
  'crossborder.flows.north': '北向跨境资金流',
  'crossborder.flows.south': '南向跨境资金流',
  'market.cn_equity.turnover': '沪深两市成交额',
  'macro.lpr.1y': '1 年期 LPR',
  'macro.lpr.5y': '5 年期 LPR',
  'macro.usdcny': '美元兑人民币',
  'macro.cfsi': '金融压力指数 CFSI',
};

const URI_SCHEMES = 'series|ev|kb|mem|ws|web|view|run|bb|wiki|brainstorm';
const URI_PATTERN = `(?:${URI_SCHEMES}):\\/\\/[^\\s，。；、）)】\\][\`"'<>]+`;

export interface ParsedUri {
  scheme: UriScheme;
  path: string;
  meta: (typeof SCHEME_META)[UriScheme];
}

export function parseUri(uri: string): ParsedUri | null {
  const match = /^([a-z]+):\/\/(.+)$/.exec(uri.trim());
  if (!match) return null;
  const scheme = match[1] as UriScheme;
  const meta = SCHEME_META[scheme];
  if (!meta) return null;
  return { scheme, path: match[2], meta };
}

/** 把裸句柄转成人话；合成型 id 只显示类型，语义型路径才展示内容。 */
export function humanizeUri(uri: string): string {
  const parsed = parseUri(uri);
  if (!parsed) return uri;
  if (parsed.scheme === 'series' && SERIES_NAMES[parsed.path]) return SERIES_NAMES[parsed.path];
  if (parsed.scheme === 'web') {
    try {
      return new URL(parsed.path).hostname;
    } catch {
      return parsed.meta.label;
    }
  }
  if (parsed.scheme === 'ws') {
    const name = parsed.path.split('/').filter(Boolean).pop();
    return name ? `${parsed.meta.label} · ${name}` : parsed.meta.label;
  }
  if (parsed.scheme === 'series') {
    const path = parsed.path.replace(/[._]/g, ' ');
    const short = path.length > 22 ? `${path.slice(0, 22)}…` : path;
    return `${parsed.meta.label} · ${short}`;
  }
  if (parsed.scheme === 'ev' || parsed.scheme === 'kb') {
    const clean = parsed.path.replace(/^ev_/, '');
    if (clean.length > 6 && !/^[0-9a-f]{6,}$/i.test(clean)) {
      const short = clean.length > 20 ? `${clean.slice(0, 20)}…` : clean;
      return `${parsed.meta.label} · ${short}`;
    }
  }
  // 其他机器编号只留类型。
  return parsed.meta.label;
}

/** 把正文里的裸 URI（非已有 Markdown 链接）转为标准 Markdown 链接，交由 Streamdown 自定义 `a` 渲染为 UriChip。 */
export function linkifyUrisInMarkdown(text: string): string {
  const unwrapped = text.replace(new RegExp(`\`\\s*(${URI_PATTERN})\\s*\``, 'g'), '$1');
  const mdLinkOrUri = new RegExp(`(\\[[^\\]]*\\]\\(${URI_PATTERN}\\))|(${URI_PATTERN})`, 'g');
  return unwrapped.replace(
    mdLinkOrUri,
    (full, existingLink: string | undefined, bareUri: string | undefined) => {
      if (existingLink) return existingLink;
      if (!bareUri) return full;
      return `[${humanizeUri(bareUri)}](${bareUri})`;
    },
  );
}
