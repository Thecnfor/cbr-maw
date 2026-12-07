import type { ChatQuoteInput } from '@cbr-maw/contracts';
import { useAgentSessionStore } from '../store/agentSession';
import { useCaseStore } from '../store/case';
import { useChatStore } from '../store/chat';
import { usePageActionStore } from '../store/pageActions';
import { composeViewContext, usePageContextStore } from '../store/pageContext';
import { useUiStore } from '../store/ui';
import { orpcClient } from './orpc';

/**
 * 从任意业务空间向 AI 工作台投递内容。
 *
 * - `askAssistant`：只写入输入框草稿并打开侧舱，不自动发送。引用页面上下文、
 *   划词追问都属于「把材料放进输入框」，用户确认措辞后再发送。
 * - `sendAssistant`：明确动作（开始研判、提交批注回复）才直接发送。
 */

async function ensureSession(): Promise<string> {
  const ui = useUiStore.getState();
  if (!ui.aiDockOpen) ui.setAiDockOpen(true);

  let sessionId = useAgentSessionStore.getState().activeSessionId;
  if (!sessionId) {
    const created = await orpcClient.agent.sessionsCreate();
    useAgentSessionStore.getState().setActiveSessionId(created.id);
    sessionId = created.id;
  }
  return sessionId;
}

export async function askAssistant(question: string): Promise<void> {
  const text = question.trim();
  if (!text) return;
  const sessionId = await ensureSession();
  const store = useChatStore.getState();
  const current = store.slices[sessionId]?.draft ?? '';
  const next = current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
  store.setDraft(sessionId, next);
}

/** 页面划词：原文作为独立引用块进入草稿，question 只保留用户的问题。 */
export async function askAssistantQuote(
  quote: ChatQuoteInput,
  question = '请核查这段内容的证据依据。',
): Promise<void> {
  const sessionId = await ensureSession();
  const store = useChatStore.getState();
  store.addQuotes(sessionId, [quote]);
  const current = store.slices[sessionId]?.draft ?? '';
  if (!current.trim()) store.setDraft(sessionId, question);
}

export async function sendAssistant(question: string): Promise<void> {
  const trimmed = question.trim();
  if (!trimmed) return;

  const sessionId = await ensureSession();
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
