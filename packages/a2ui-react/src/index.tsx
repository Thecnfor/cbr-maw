import type { CatalogComponentType } from '@cbr-maw/a2ui-catalog';
import { checkNumericRef, REF_NUMERIC_FIELDS, validateCatalogComponent } from '@cbr-maw/a2ui-catalog';
import type { A2uiMessage } from '@cbr-maw/contracts';
import { Alert, Badge, Button, Divider, Metric, riskMeta, Surface } from '@cbr-maw/design-system';
import { AlertTriangle, ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import React from 'react';
import { create } from 'zustand';

/**
 * `renderNode` 实际实现渲染分支的组件集合。
 * 必须与 `ALLOWED_CATALOG_COMPONENTS` 完全一致：白名单放行但无渲染器会让组件静默消失。
 * 由 `coverage.test.ts` 锁死。
 */
export const RENDERED_COMPONENTS: readonly CatalogComponentType[] = [
  'Column',
  'Row',
  'Grid',
  'Card',
  'Divider',
  'MetricCard',
  'RiskBadge',
  'EvidenceCard',
  'ConflictCard',
  'TransmissionChain',
  'ConfirmActionCard',
  'MarkdownProse',
];

export interface A2uiComponentNode {
  id: string;
  component: string;
  props: Record<string, unknown>;
  children?: string[];
}

export interface A2uiSurfaceState {
  surfaceId: string;
  rootComponentId: string;
  components: Record<string, A2uiComponentNode>;
  dataModel: Record<string, unknown>;
  interrupted?: boolean;
}

interface A2uiStore {
  surfaces: Record<string, A2uiSurfaceState>;
  applyMessage: (msg: A2uiMessage) => void;
  markInterrupted: (surfaceId: string) => void;
  clearSurfaces: () => void;
}

export const useA2uiStore = create<A2uiStore>((set) => ({
  surfaces: {},
  applyMessage: (msg) =>
    set((state) => {
      if (msg.type === 'createSurface') {
        return {
          surfaces: {
            ...state.surfaces,
            [msg.surfaceId]: {
              surfaceId: msg.surfaceId,
              rootComponentId: msg.rootComponentId,
              components: {},
              dataModel: {},
            },
          },
        };
      }
      if (msg.type === 'updateComponents') {
        const cur = state.surfaces[msg.surfaceId];
        if (!cur) return state;
        const nextComps = { ...cur.components };
        for (const c of msg.components) {
          nextComps[c.id] = c;
        }
        return {
          surfaces: {
            ...state.surfaces,
            [msg.surfaceId]: { ...cur, components: nextComps },
          },
        };
      }
      if (msg.type === 'updateDataModel') {
        const cur = state.surfaces[msg.surfaceId];
        if (!cur) return state;
        return {
          surfaces: {
            ...state.surfaces,
            [msg.surfaceId]: {
              ...cur,
              dataModel: { ...cur.dataModel, [msg.path]: msg.value },
            },
          },
        };
      }
      if (msg.type === 'deleteSurface') {
        const copy = { ...state.surfaces };
        delete copy[msg.surfaceId];
        return { surfaces: copy };
      }
      return state;
    }),
  markInterrupted: (surfaceId) =>
    set((state) => {
      const cur = state.surfaces[surfaceId];
      if (!cur) return state;
      return { surfaces: { ...state.surfaces, [surfaceId]: { ...cur, interrupted: true } } };
    }),
  clearSurfaces: () => set({ surfaces: {} }),
}));

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** 把结构化数值字段解析为展示文本；非 ref 或缺失时给出降级标注。 */
function resolveNumericField(
  raw: unknown,
  resolveEvidence: ((id: string) => { value: number; unit?: string } | null) | undefined,
): { text: string; unverified: boolean; pending: boolean } {
  const check = checkNumericRef(raw, false);
  if (check.status === 'streaming_pending') {
    return { text: '…', unverified: false, pending: true };
  }
  if (check.status === 'literal_violation') {
    // 明确字面数字或未核验文本：降级为灰色「未核验」，绝不当作确定性数值。
    return { text: typeof raw === 'string' ? raw : '未核验', unverified: true, pending: false };
  }
  const resolved = resolveEvidence?.(check.evidenceId);
  if (!resolved) {
    return { text: `未核验（${check.evidenceId}）`, unverified: true, pending: false };
  }
  return {
    text: `${resolved.value}${resolved.unit ? ` ${resolved.unit}` : ''}`,
    unverified: false,
    pending: false,
  };
}

export const A2uiSurfaceRenderer: React.FC<{
  surfaceId: string;
  onAction?: (actionId: string, idempotencyKey: string) => void;
  /** 证据解析器：把 ref("ev_xxx") 解析为确定性工具数值。 */
  resolveEvidence?: (evidenceId: string) => { value: number; unit?: string } | null;
}> = ({ surfaceId, onAction, resolveEvidence }) => {
  const surface = useA2uiStore((s) => s.surfaces[surfaceId]);
  if (!surface) return null;

  const renderNode = (nodeId: string): React.ReactNode => {
    const node = surface.components[nodeId];
    if (!node) return null;

    const check = validateCatalogComponent(node.component, node.props);
    if (!check.ok) {
      return (
        <Alert key={node.id} tone="danger" icon={<ShieldAlert className="size-3.5" strokeWidth={1.6} />}>
          {check.reason}
        </Alert>
      );
    }

    const children = node.children?.map((cid) => renderNode(cid));
    const p = node.props;

    switch (check.type) {
      case 'Column':
        return (
          <div key={node.id} className="flex flex-col gap-2.5">
            {children}
          </div>
        );
      case 'Row':
        return (
          <div key={node.id} className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {children}
          </div>
        );
      case 'Grid':
        return (
          <div key={node.id} className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {children}
          </div>
        );
      case 'Card':
        return (
          <Surface key={node.id} padding="sm">
            {p.title ? (
              <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-1.5">
                <span className="text-body font-semibold text-[var(--text-primary)]">{str(p.title)}</span>
                {p.subtitle ? <span className="meta shrink-0">{str(p.subtitle)}</span> : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-2">{children}</div>
          </Surface>
        );
      case 'Divider':
        return <Divider key={node.id} />;
      case 'MetricCard': {
        const numeric = REF_NUMERIC_FIELDS.MetricCard ?? ['value'];
        const resolved = resolveNumericField(p[numeric[0]], resolveEvidence);
        return (
          <Metric
            key={node.id}
            label={str(p.label)}
            value={resolved.unverified ? `${resolved.text} · 未核验` : resolved.text}
            subtext={p.subtext ? str(p.subtext) : undefined}
          />
        );
      }
      case 'TransmissionChain': {
        const nodes = Array.isArray(p.nodes) ? (p.nodes as string[]) : [];
        return (
          <div
            key={node.id}
            className="flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2"
          >
            {nodes.map((n, idx) => (
              <React.Fragment key={`${n}-${idx}`}>
                <Badge tone="neutral" pill={false} className="font-mono-code">
                  {n}
                </Badge>
                {idx < nodes.length - 1 ? (
                  <ArrowRight className="size-3 text-[var(--text-tertiary)]" strokeWidth={1.6} aria-hidden />
                ) : null}
              </React.Fragment>
            ))}
          </div>
        );
      }
      case 'ConfirmActionCard':
        return (
          <Alert
            key={node.id}
            tone="warn"
            icon={<AlertTriangle className="size-3.5" strokeWidth={1.6} />}
            title={str(p.title)}
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => onAction?.(str(p.action_id), str(p.idempotency_key))}
              >
                <CheckCircle2 className="size-3" strokeWidth={1.7} />
                确认执行
              </Button>
            }
          >
            {str(p.description)}
          </Alert>
        );
      case 'MarkdownProse':
        return (
          <p key={node.id} className="text-body leading-relaxed text-pretty text-[var(--text-secondary)]">
            {str(p.content)}
          </p>
        );
      case 'RiskBadge': {
        // 白名单校验通过但无渲染器会静默渲染为空白——比 fail-closed 更危险。
        const meta = riskMeta(str(p.level) || 'medium');
        return (
          <span key={node.id} className="inline-flex">
            <Badge tone={meta.tone}>{p.label ? str(p.label) : meta.label}</Badge>
          </span>
        );
      }
      case 'EvidenceCard':
        return (
          <Surface key={node.id} padding="sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-dense font-medium text-[var(--text-primary)]">{str(p.title)}</span>
              <span className="meta shrink-0">{str(p.evidence_id)}</span>
            </div>
            {p.as_of ? <div className="meta mt-0.5">as_of {str(p.as_of)}</div> : null}
            {p.excerpt ? (
              <p className="mt-1.5 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
                {str(p.excerpt)}
              </p>
            ) : null}
          </Surface>
        );
      case 'ConflictCard':
        return (
          <Alert
            key={node.id}
            tone="warn"
            icon={<AlertTriangle className="size-3" strokeWidth={1.6} />}
            title={
              <span className="flex items-center gap-1.5">
                {str(p.topic)}
                <Badge tone="neutral" pill={false}>
                  {str(p.kind)}
                </Badge>
              </span>
            }
          >
            {str(p.resolution_note)}
          </Alert>
        );
      default:
        return null;
    }
  };

  return <div className="mt-2">{renderNode(surface.rootComponentId)}</div>;
};
