import { useAgentSessionStore } from '../store/agentSession';
import { useCaseStore } from '../store/case';
import { useChatStore } from '../store/chat';
import { usePageActionStore } from '../store/pageActions';
import { composeViewContext, usePageContextStore } from '../store/pageContext';
import { useUiStore } from '../store/ui';
import { orpcClient } from './orpc';

/**
 * 从任意业务空间直接向右侧 AI 工作台投递问题，并自动带上当前 ViewContext 与研究单元时点。
 */
export async function askAssistant(question: string): Promise<void> {
  const trimmed = question.trim();
  if (!trimmed) return;

  const ui = useUiStore.getState();
  if (!ui.aiDockOpen) ui.setAiDockOpen(true);

  let sessionId = useAgentSessionStore.getState().activeSessionId;
  if (!sessionId) {
    const created = await orpcClient.agent.sessionsCreate();
    useAgentSessionStore.getState().setActiveSessionId(created.id);
    sessionId = created.id;
  }

  const { asOf, currentCard } = useCaseStore.getState();
  const page = usePageContextStore.getState();
  const pageActions = usePageActionStore.getState().actions;
  const visibleFacts = page.facts.filter((f) => f.value && f.value !== '—');

  void useChatStore.getState().send(sessionId, trimmed, {
    contextCard: currentCard,
    asOf,
    pageContext: { space: page.space, title: page.title, facts: visibleFacts },
    viewContext: composeViewContext(page, page.view, asOf, pageActions),
  });
}
