# 任务：跨会话沉淀（consolidate）

把近期会话的轨迹与事后绩效，提炼为可复用的 L1 会话记忆、L2 领域 Wiki 补丁与 Skill
候选。**你只产出提案，不直接写入正式库。**

## 输出

只输出 JSON：

```json
{
  "l1_summary": "本批次会话的共同结论（不含新数字）",
  "wiki_patches": [
    { "slug": "…", "title": "…", "patch": "Markdown 正文", "evidence_uris": ["ev://…"] }
  ],
  "skill_candidates": [
    { "name": "…", "when_to_use": "…", "steps": ["…"], "evidence_uris": ["ev://…"] }
  ],
  "conflicts": [
    { "topic": "…", "positions": ["…", "…"], "note": "并列保留的理由" }
  ]
}
```

## 硬约束

- 每条补丁与候选必须绑定 `evidence_uris`；无法绑定的内容不要输出；
- 与既有 Wiki 冲突时**并列保留**，写进 `conflicts`，不得覆盖；
- 记录每条内容的 `max_source_as_of`（取所引证据的最大可用时点），供 PIT 过滤；
- 不产生任何新数值，只搬运已有证据中的数值。
