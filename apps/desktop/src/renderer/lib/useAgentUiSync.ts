import type { UiCommandPayload } from '@cbr-maw/core';
import { useEffect } from 'react';
import { useAgentSessionStore } from '../store/agentSession';
import { useCaseStore } from '../store/case';
import { usePageContextStore } from '../store/pageContext';
import { useUiStore } from '../store/ui';
import { useSetSpace } from './nav';
import { orpcClient } from './orpc';
import { isSpace, SPACE_META, type SpaceId } from './spaces';

/**
 * 双向同步当前视图状态（`view://current`）并响应来自 CLI/MCP UDS 桥接的界面联动指令。
 */
export function useAgentUiSync(space: SpaceId) {
  const setSpace = useSetSpace();
  const asOf = useCaseStore((s) => s.asOf);
  const currentRunId = useCaseStore((s) => s.currentCard?.run_id ?? null);
  const pageTitle = usePageContextStore((s) => s.title);
  const pageFacts = usePageContextStore((s) => s.facts);
  const viewCtx = usePageContextStore((s) => s.view);

  useEffect(() => {
    const timer = setTimeout(() => {
      void orpcClient.system
        .uiStateReport({
          space,
          title: pageTitle || SPACE_META[space].label,
          asOf,
          currentRunId,
          facts: pageFacts ?? [],
          resources: viewCtx.resources ?? [`space://${space}`],
          selection: viewCtx.selection ?? null,
        })
        .catch(() => undefined);
    }, 120);
    return () => clearTimeout(timer);
  }, [space, asOf, currentRunId, pageTitle, pageFacts, viewCtx]);

  useEffect(() => {
    const handler = (event: Event) => {
      const cmd = (event as CustomEvent<UiCommandPayload>).detail;
      if (!cmd?.action) return;
      if (cmd.action === 'navigate' && isSpace(cmd.space)) {
        setSpace(cmd.space);
      } else if (cmd.action === 'set_as_of' && cmd.asOf) {
        useCaseStore.getState().setAsOf(cmd.asOf);
      } else if (cmd.action === 'open_welcome') {
        if (cmd.open === false) useUiStore.getState().setWelcomeOpen(false);
        else useUiStore.getState().openWelcome();
      } else if (cmd.action === 'toggle_ai_dock') {
        const ui = useUiStore.getState();
        ui.setAiDockOpen(cmd.open ?? !ui.aiDockOpen);
      } else if (cmd.action === 'inspect_run' && cmd.runId) {
        void orpcClient.investigations
          .get({ id: cmd.runId })
          .then((card) => {
            if (card) useCaseStore.getState().setCurrentCard(card as never);
            setSpace('investigation');
          })
          .catch(() => undefined);
      } else if (cmd.action === 'inspect_evidence' && cmd.evidenceId) {
        const current = useCaseStore.getState().currentCard;
        const found = current?.evidence?.find((ev) => ev.evidence_id === cmd.evidenceId);
        if (found) useCaseStore.getState().setInspectedEvidence(found);
      } else if (cmd.action === 'focus_session' && cmd.sessionId) {
        useAgentSessionStore.getState().setActiveSessionId(cmd.sessionId);
        setSpace('ai');
      }
    };
    window.addEventListener('cbr:ui:command', handler);
    return () => window.removeEventListener('cbr:ui:command', handler);
  }, [setSpace]);
}
