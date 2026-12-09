import path from 'node:path';
import type { CampaignMeta } from '@cbr-maw/contracts';
import type { CoreRuntime } from '../runtime/context.js';

const CAMPAIGNS_UNAVAILABLE = 'E_DATA_MISSING: 历史危机情景由服务端提供，当前数据源尚未接入';
const TUTORIAL_UNAVAILABLE = 'E_DATA_MISSING: 教程工作区由服务端提供，当前数据源尚未接入';

export function listCampaigns(_runtime: CoreRuntime): CampaignMeta[] {
  return [];
}

export async function activateCampaign(
  _runtime: CoreRuntime,
  _id: string,
): Promise<{ ok: boolean; error?: string }> {
  return { ok: false, error: CAMPAIGNS_UNAVAILABLE };
}

export function getTutorialStatus(runtime: CoreRuntime): { active: boolean; workspace: string } {
  const ws = runtime.kernel.raw.workspacePath;
  return { active: false, workspace: ws };
}

export async function startTutorialSession(
  _runtime: CoreRuntime,
): Promise<{ ok: boolean; workspace: string; error?: string }> {
  return { ok: false, workspace: '', error: TUTORIAL_UNAVAILABLE };
}

export async function finishTutorialSession(
  runtime: CoreRuntime,
): Promise<{ ok: boolean; workspace: string }> {
  const defaultDb = path.join(runtime.dataHome, 'workspaces', 'default.duckdb');
  await runtime.kernel.switchWorkspace(defaultDb);
  return { ok: true, workspace: defaultDb };
}
