import { orpcClient } from '../lib/orpc';

type SessionDetail = Awaited<ReturnType<typeof orpcClient.agent.sessionsGet>>;

const runEpochs = new Map<string, number>();
const historyTokens = new Map<string, number>();
const historyRequests = new Map<string, Promise<SessionDetail>>();

export function currentRunEpoch(sessionId: string): number {
  return runEpochs.get(sessionId) ?? 0;
}

export function beginRunEpoch(sessionId: string): number {
  const epoch = currentRunEpoch(sessionId) + 1;
  runEpochs.set(sessionId, epoch);
  invalidateSessionHistory(sessionId);
  return epoch;
}

export function isStaleRunEpoch(sessionId: string, epoch: number): boolean {
  return currentRunEpoch(sessionId) !== epoch;
}

export function currentHistoryVersion(sessionId: string): number {
  return historyTokens.get(sessionId) ?? 0;
}

/** 新运行或终态对账开始后，此前发出的历史响应不得覆盖当前消息。 */
export function invalidateSessionHistory(sessionId: string): void {
  historyTokens.set(sessionId, currentHistoryVersion(sessionId) + 1);
  historyRequests.delete(sessionId);
}

export function isStaleHistoryVersion(sessionId: string, version: number): boolean {
  return currentHistoryVersion(sessionId) !== version;
}

export function sharedSessionHistory(sessionId: string): Promise<SessionDetail> {
  const existing = historyRequests.get(sessionId);
  if (existing) return existing;
  const request = orpcClient.agent.sessionsGet({ id: sessionId });
  historyRequests.set(sessionId, request);
  return request;
}

export function clearSessionHistory(sessionId: string, request: Promise<SessionDetail>): void {
  if (historyRequests.get(sessionId) === request) historyRequests.delete(sessionId);
}
