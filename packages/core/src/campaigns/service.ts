import fs from 'node:fs';
import path from 'node:path';
import type { CampaignMeta } from '@cbr-maw/contracts';
import type { CoreRuntime } from '../runtime/context.js';

export function listCampaigns(runtime: CoreRuntime): CampaignMeta[] {
  const dir = path.join(runtime.repoRoot, 'data', 'campaigns');
  if (!fs.existsSync(dir)) return [];
  const out: CampaignMeta[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const metaPath = path.join(dir, name, 'meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        out.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CampaignMeta);
      } catch {
        /* skip malformed */
      }
    }
  }
  return out;
}

export async function activateCampaign(
  runtime: CoreRuntime,
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  const campaignDir = path.join(runtime.repoRoot, 'data', 'campaigns', id);
  if (!fs.existsSync(campaignDir)) {
    return { ok: false, error: `未找到历史档案：${id}` };
  }
  const wsPath = path.join(runtime.dataHome, 'workspaces', `campaign_${id}.duckdb`);
  const demoDb = path.join(runtime.repoRoot, 'data', 'demo', 'demo.duckdb');
  if (!fs.existsSync(wsPath) && fs.existsSync(demoDb)) {
    fs.mkdirSync(path.dirname(wsPath), { recursive: true });
    fs.copyFileSync(demoDb, wsPath);
    const demoMem = `${demoDb}.memory`;
    const wsMem = `${wsPath}.memory`;
    if (fs.existsSync(demoMem) && !fs.existsSync(wsMem)) {
      fs.cpSync(demoMem, wsMem, { recursive: true });
    }
  }
  await runtime.kernel.switchWorkspace(wsPath);
  return { ok: true };
}

export function getTutorialStatus(runtime: CoreRuntime): { active: boolean; workspace: string } {
  const ws = runtime.kernel.raw.workspacePath;
  return { active: ws.includes('demo.duckdb'), workspace: ws };
}

export async function startTutorialSession(
  runtime: CoreRuntime,
): Promise<{ ok: boolean; workspace: string }> {
  const demoDb = path.join(runtime.repoRoot, 'data', 'demo', 'demo.duckdb');
  await runtime.kernel.switchWorkspace(demoDb);
  return { ok: true, workspace: demoDb };
}

export async function finishTutorialSession(
  runtime: CoreRuntime,
): Promise<{ ok: boolean; workspace: string }> {
  const defaultDb = path.join(runtime.dataHome, 'workspaces', 'default.duckdb');
  await runtime.kernel.switchWorkspace(defaultDb);
  return { ok: true, workspace: defaultDb };
}
