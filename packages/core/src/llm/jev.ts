import type { SecretStore } from '../secrets/secret-store.js';

export interface JevVerdict {
  choice: 'confirmed' | 'refuted' | 'uncertain' | 'undecided';
  confidence: number | null;
  judge_available: boolean;
  rationale: string;
}

export class JevJudgeClient {
  constructor(
    private readonly secrets: SecretStore,
    private readonly baseUrl = process.env.JEV_BASE_URL || 'https://api.typesafe.ai',
    private readonly model = process.env.JEV_MODEL || 'jev-1.14.0',
  ) {}

  async isAvailable(): Promise<boolean> {
    const k = await this.secrets.get('TYPESAFE_API_KEY');
    return Boolean(k && k.length > 0);
  }

  async verifyClaim(claimText: string, evidenceText: string): Promise<JevVerdict> {
    const key = await this.secrets.get('TYPESAFE_API_KEY');
    if (!key) {
      return this.ruleFallback(claimText, evidenceText);
    }

    try {
      const resp = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/systemone`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          state: { claim: claimText, evidence: evidenceText },
          questions: {
            verdict: {
              type: 'choice',
              instructions: '判断该风险主张是否得到所附证据的严格支持。',
              criteria: {
                confirmed: '证据明确支持该主张',
                refuted: '证据与该主张相矛盾',
                uncertain: '证据不足以判定',
              },
            },
          },
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!resp.ok) {
        return this.ruleFallback(claimText, evidenceText);
      }
      const data = (await resp.json()) as {
        answers?: { verdict?: { choice?: string; confidence?: number } };
      };
      const v = data?.answers?.verdict;
      const choice = v?.choice === 'confirmed' || v?.choice === 'refuted' ? v.choice : 'uncertain';
      return {
        choice,
        confidence: typeof v?.confidence === 'number' ? v.confidence : null,
        judge_available: true,
        rationale: `JEV 语义裁判 (${this.model}) 判定为 ${choice}`,
      };
    } catch {
      return this.ruleFallback(claimText, evidenceText);
    }
  }

  private ruleFallback(_claimText: string, evidenceText: string): JevVerdict {
    // 治理硬约束（harness-redesign §8.2）：裁判不可用一律 undecided，
    // 交人工审核或走保守默认分支。绝不因为「证据非空」就判 confirmed。
    if (!evidenceText || evidenceText.trim().length === 0) {
      return {
        choice: 'undecided',
        confidence: null,
        judge_available: false,
        rationale: '裁判不可用（未使用模型判断，无置信度）：缺少可核验证据，需人工审核。',
      };
    }
    return {
      choice: 'undecided',
      confidence: null,
      judge_available: false,
      rationale: '裁判不可用（未使用模型判断，无置信度）：证据非空但未做语义核验，需人工审核。',
    };
  }
}
