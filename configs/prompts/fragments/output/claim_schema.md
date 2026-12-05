# 输出结构：claim JSON schema

> 本片段是所有角色的统一输出契约。只输出一个 JSON 对象，不要 markdown 代码块。

```json
{
  "headline": "一句话标题（尽量不含数字）",
  "risk_level_assessment": "low | medium | high | critical | null（仅参考）",
  "claims": [
    {
      "claim_type": "numeric",
      "subject": "指标名称（不含数字）",
      "text": "指标名称 + 为 + value + unit。",
      "value": 0.0,
      "unit": "ratio",
      "direction": null,
      "evidence_ids": ["ev_tool_..."],
      "confidence": 0.0
    },
    {
      "claim_type": "text",
      "subject": "知识库主题",
      "text": "概括性结论",
      "value": null,
      "unit": null,
      "direction": null,
      "evidence_ids": ["ev_kb_..."],
      "confidence": 0.0
    },
    {
      "claim_type": "directional",
      "subject": "判断对象",
      "text": "方向性判断",
      "value": null,
      "unit": null,
      "direction": "up",
      "evidence_ids": ["ev_sig_..."],
      "confidence": 0.0
    }
  ],
  "action": "本主体的离散行动（见角色片段），不属于你的角色时填 null",
  "recommendation": "可执行的关注/仓位/融资安排建议（尽量不出现数字；如引用数字必须来自证据包）",
  "limitations": ["结论局限、数据口径、时点限制"],
  "decision_loss_comment": "对决策损失权衡的一句话说明"
}
```

## 数量与语气

- claims 3-6 条；若证据包有数值证据，至少 1 条 numeric；若有 KB 证据，至少 1 条 text；
- 中文、专业、克制；不使用「必涨 / 必跌 / 稳赚」等确定性表述，不使用感叹号；
- 严格区分事实（有 evidence_id 支撑）与建议（`recommendation`）；
- 不确定时明确说「证据不足」，不得用模糊措辞掩盖缺证。
