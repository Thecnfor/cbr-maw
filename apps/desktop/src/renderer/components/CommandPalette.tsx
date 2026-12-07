import type { RecallHit } from '@cbr-maw/contracts';
import { Kbd, Spinner } from '@cbr-maw/design-system';
import { useNavigate } from '@tanstack/react-router';
import { Command } from 'cmdk';
import { Activity, Database, FileText, MessageSquare, MessageSquarePlus, Search } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useResourceDetail } from '../features/ai/ResourceDetail';
import { type buildCommandTable, requiresApproval } from '../lib/commands';
import { orpcClient } from '../lib/orpc';
import { isSpace, SPACE_META } from '../lib/spaces';
import { useAgentSessionStore } from '../store/agentSession';
import { ACTION_ICONS, NAV_ICONS } from './AppShellChrome';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commandTable: ReturnType<typeof buildCommandTable>;
  onRunCommand: (id: string) => void;
}

const HIT_META: Record<
  RecallHit['kind'],
  { label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  session: { label: '会话', icon: MessageSquare },
  memory: { label: '记忆', icon: Database },
  kb: { label: '知识库', icon: FileText },
  series: { label: '序列', icon: Activity },
  wiki: { label: 'Wiki', icon: FileText },
  skills: { label: '技能', icon: FileText },
  blackboard: { label: '黑板', icon: FileText },
  situation: { label: '态势', icon: Activity },
};

function hitGroup(kind: RecallHit['kind']): string {
  if (kind === 'session') return '会话';
  if (kind === 'memory') return '记忆';
  if (kind === 'kb' || kind === 'wiki') return '知识';
  return '数据';
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  commandTable,
  onRunCommand,
}) => {
  const navigate = useNavigate();
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);
  const openDetail = useResourceDetail().open;
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<RecallHit[]>([]);
  const [searching, setSearching] = useState(false);

  const trimmed = query.trim();

  // 服务端全文检索去抖；命令与页面仍在本地即时过滤。
  useEffect(() => {
    if (!open) return;
    if (trimmed.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void orpcClient.knowledge
        .globalSearch({ query: trimmed, limit: 8 })
        .then((res) => {
          if (!cancelled) setHits((res.hits ?? []) as RecallHit[]);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, trimmed]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHits([]);
    }
  }, [open]);

  const filteredCommands = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return commandTable;
    return commandTable.filter((cmd) => {
      const hay = `${cmd.label} ${(cmd.keywords ?? []).join(' ')}`.toLowerCase();
      return q.split(/\s+/).every((token) => hay.includes(token));
    });
  }, [commandTable, trimmed]);

  const navCommands = filteredCommands.filter((c) => c.group === '工作空间');
  const actionCommands = filteredCommands.filter((c) => c.group === '动作' && !requiresApproval(c));
  const hitGroups = useMemo(() => {
    const groups = new Map<string, RecallHit[]>();
    for (const hit of hits) {
      const name = hitGroup(hit.kind);
      const bucket = groups.get(name) ?? [];
      bucket.push(hit);
      groups.set(name, bucket);
    }
    return [...groups.entries()];
  }, [hits]);

  const hasResults = navCommands.length > 0 || actionCommands.length > 0 || hitGroups.length > 0 || searching;

  const openHit = (hit: RecallHit) => {
    onOpenChange(false);
    if (hit.kind === 'session') {
      const sessionId = hit.uri.slice('session://'.length).split('#')[0];
      if (sessionId) setActiveSessionId(sessionId);
      void navigate({ to: '/$space', params: { space: 'ai' }, search: {} });
      return;
    }
    const meta = HIT_META[hit.kind] ?? HIT_META.kb;
    openDetail({
      title: hit.title || meta.label,
      subtitle: meta.label,
      detail: hit.excerpt,
      uri: hit.uri,
    });
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="全局搜索"
      loop
      shouldFilter={false}
      overlayClassName="fixed inset-0 z-[var(--z-overlay)] bg-[var(--surface-scrim)] cmdk-overlay-enter"
      contentClassName="cmdk-content-enter fixed inset-x-0 top-[min(12vh,4.5rem)] z-[var(--z-modal)] mx-auto flex max-h-[calc(100dvh-6rem)] w-[calc(100vw-2rem)] max-w-xl flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-overlay)] shadow-[var(--shadow-e3)]"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4">
        <Search className="size-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.6} />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="搜索会话、记忆、知识库、序列，或跳转页面…"
          className="h-12 w-full bg-transparent text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
        />
        {searching ? <Spinner className="size-3.5" /> : <Kbd className="shrink-0">Esc</Kbd>}
      </div>
      <Command.List className="min-h-0 flex-1 max-h-[min(60dvh,26rem)] overflow-y-auto overscroll-contain p-1.5">
        {!hasResults ? (
          <div className="py-10 text-center text-dense text-[var(--text-tertiary)]">
            没有匹配的会话、资料或命令。
          </div>
        ) : null}

        {hitGroups.map(([group, items]) => (
          <Command.Group
            key={group}
            heading={group}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-meta [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
          >
            {items.map((hit) => {
              const meta = HIT_META[hit.kind] ?? HIT_META.kb;
              const Icon = meta.icon;
              return (
                <Command.Item
                  key={hit.uri}
                  value={`${hit.title} ${hit.excerpt}`}
                  onSelect={() => openHit(hit)}
                  className="cmdk-item group flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1 text-body text-[var(--text-secondary)]"
                >
                  <Icon
                    className="size-4 shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] group-aria-selected:text-[var(--text-primary)]"
                    strokeWidth={1.6}
                  />
                  <span className="min-w-0 flex-1 truncate">{hit.title}</span>
                  <span className="min-w-0 flex-[1.6] truncate text-meta text-[var(--text-tertiary)]">
                    {hit.excerpt}
                  </span>
                </Command.Item>
              );
            })}
          </Command.Group>
        ))}

        {navCommands.length > 0 ? (
          <Command.Group
            heading="工作空间"
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-meta [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
          >
            {navCommands.map((cmd) => {
              const spaceId = cmd.id.slice('ui.navigate.'.length);
              if (!isSpace(spaceId)) return null;
              const Icon = NAV_ICONS[spaceId];
              const meta = SPACE_META[spaceId];
              return (
                <Command.Item
                  key={cmd.id}
                  value={cmd.id}
                  onSelect={() => onRunCommand(cmd.id)}
                  className="cmdk-item group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body text-[var(--text-secondary)]"
                >
                  <Icon
                    className="size-4 shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] group-aria-selected:text-[var(--text-primary)]"
                    strokeWidth={1.6}
                  />
                  <span>前往 {meta.label}</span>
                  <span className="ml-auto text-meta text-[var(--text-tertiary)] opacity-70 group-aria-selected:opacity-100">
                    {meta.hint}
                  </span>
                </Command.Item>
              );
            })}
          </Command.Group>
        ) : null}

        {actionCommands.length > 0 ? (
          <Command.Group
            heading="动作"
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-meta [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
          >
            {actionCommands.map((cmd) => {
              const Icon = ACTION_ICONS[cmd.id] ?? MessageSquarePlus;
              return (
                <Command.Item
                  key={cmd.id}
                  value={cmd.id}
                  onSelect={() => onRunCommand(cmd.id)}
                  className="cmdk-item group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body text-[var(--text-secondary)]"
                >
                  <Icon
                    className="size-4 shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] group-aria-selected:text-[var(--text-primary)]"
                    strokeWidth={1.6}
                  />
                  <span>{cmd.label}</span>
                </Command.Item>
              );
            })}
          </Command.Group>
        ) : null}
      </Command.List>
    </Command.Dialog>
  );
};
