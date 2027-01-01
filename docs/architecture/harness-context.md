# Harness 研究状态与证据上下文设计

- 状态：目标设计，未实施
- 上游：[Agent 编排设计](harness-redesign.md)、[中心控制面与桌面运行时](cloud-control-plane.md)
- 目标：在有限上下文、步数、延迟与成本下，提高 Agent 获取充分证据、发现缺口、调用正确工具和形成可核验结论的能力
- 非目标：在本文件选定图数据库、GraphRAG、神经记忆或训练方案

## 1. 第一性原理

缓存命中率、检索 top-k 和工具调用数量都不是最终目标。Agent 的研究质量取决于：

1. 是否理解当前目标、研究时点与权限边界；
2. 是否知道自己已经掌握什么、还缺什么、哪些结论冲突；
3. 是否能把有限上下文用于当前最有信息量的证据；
4. 是否能在正确的时候精读、扩展、重算、反证或停止；
5. 每一步是否可回放、可审计、可归因。

低延迟缓存可以改善第 3、4 项，但不能替代它们。语义相似也不代表可替换：不同 `as_of`、数据版本、修订、主体、项目和权限的证据不能混用。

## 2. 每轮上下文的组成

`prepareStep` 组装四类信息。系统硬约束、Prompt Registry 和工具 Schema 继续由现有 Harness 管理，不把权限或 PIT 字段暴露给模型填写。

### 2.1 ResearchState

研究状态是小型、结构化、可持续更新的工作记忆：

```ts
interface ResearchState {
  unit: {
    session_id: string;
    project_id: string;
    as_of: string;
    pit_strict: boolean;
    role_id: string;
  };
  objective: string;
  plan: Array<{
    id: string;
    question: string;
    status: 'open' | 'checking' | 'supported' | 'refuted' | 'blocked';
    evidence_uris: string[];
  }>;
  known_claims: string[];
  open_questions: string[];
  conflicts: string[];
  coverage_gaps: string[];
  cited_evidence: string[];
  active_artifacts: string[];
  budgets: {
    steps_remaining: number | null;
    context_tokens_remaining: number | null;
    elapsed_ms: number;
  };
}
```

状态只保留摘要、 ID、句柄和未决问题，不复制整段证据。状态更新与工具事件一起持久化，切换会话、侧舱/全屏和重启后从中心记录恢复。

### 2.2 EvidencePacket

证据包是一轮或一个子问题的候选证据集合：

```ts
interface EvidencePacket {
  query: string;
  as_of: string;
  coverage: {
    sources: string[];
    time_range: { start?: string; end?: string } | null;
    complete: boolean;
    missing: string[];
  };
  items: Array<{
    uri: string;
    title: string;
    excerpt: string;
    source_type: string;
    available_at?: string;
    max_source_as_of?: string;
    pit_grade?: string;
    untrusted?: boolean;
    relation_hint?: string;
  }>;
  conflicts: Array<{
    subject: string;
    evidence_uris: string[];
    kind: 'fact' | 'directional' | 'preference' | 'revision';
  }>;
  next_expansions: Array<{
    kind: 'read' | 'graph' | 'series' | 'reverse_evidence' | 'source';
    uri: string;
    reason: string;
  }>;
}
```

`coverage` 必须来自实际查询与数据源元数据，不能让 LLM 自行宣称“资料完整”。没有检索到不等于数据不存在；索引未就绪、来源超时和权限过滤要分别报告。

### 2.3 分层读取

| 层级 | 进入模型的内容 | 触发方式 |
| --- | --- | --- |
| L0 硬约束 | 角色、输出规则、数值禁令、不可信输入隔离、当前工具集 | 每轮固定 |
| L1 研究状态 | 目标、计划、缺口、冲突、已引证据、预算 | 每轮压缩注入 |
| L2 证据目录 | URI、标题、短摘要、时间、来源、覆盖与冲突 | `find` / 自动打包 |
| L3 证据正文 | 相关片段、表格 schema、图邻居、统计预览 | `read` / `expand` |
| L4 原始产物 | 完整网页、PDF、序列、明细、原始 JSON、导出文件 | 显式分页或下载 |

大结果物化到中心对象/CAS，模型只得到句柄、摘要和游标。禁止为了“让 Agent 看全”把整份文档、全表或图社区塞入上下文。

## 3. 一轮研究的控制流

```text
用户问题 / 页面 ViewContext
  → 恢复 ResearchState
  → 拆解或更新待验证问题（初期沿用主 Agent，不新增固定 LLM 规划器）
  → 选择只读工具与数据源
  → 服务端执行 ACL/PIT/版本过滤
  → 生成 EvidencePacket（含覆盖、缺口、冲突、扩展建议）
  → Agent 决定 read / 计算 / 反证 / cite / ask_human / 收敛
  → 工具结果更新证据池、计划与缺口
  → 持久化步骤、token、耗时、句柄和决策
  → 下一轮压缩历史，保留未决问题与证据索引
```

主 Agent 仍拥有开放式研究决策权；JEV 只负责现有离散控制点。不能为了统一控制流再增加一个高延迟规划 LLM，除非评测证明净收益。

## 4. 检索与扩展的职责

生产基线由确定性查询规划组合以下能力：

- 关键词/BM25：机构名、政策编号、精确术语；
- 向量召回：同义表达与跨语言语义；
- 重排：提高精选片段精度；
- 序列目录与 SQL/PIT：数值、时间窗、修订和截面；
- 文档结构：长文档章节、页码、表格与附件；
- 图扩展：实体关系、事件、政策传导、支持/矛盾证据；
- 会话与项目记忆：当前研究已经确认的事实和未决问题。

图扩展返回的是关系候选和原始证据入口，不是自动成立的因果结论。GraphRAG、LazyGraphRAG、HippoRAG、LightRAG、PageIndex 与神经记忆只通过同一 `ResearchResource` 接口做离线或影子对照，不改变 ACI 外形。

## 5. 缓存与失效

### 5.1 缓存键

至少包含：

```text
tenant + project + subject + role + permission_version
+ as_of + pit_strict + source/index/data_version
+ tool + normalized_params + evidence_visibility
```

公共语料可跨租户共享物理对象与索引页，但个性化排序、权限过滤后的结果、证据包和模型上下文不能跨主体复用。

### 5.2 禁止事项

- 不按 query 单独做语义结果缓存；
- 不把相似问题的数值、时间窗或 `as_of` 复用给另一研究单元；
- 不缓存“有权限”这一判断而不绑定权限版本和短 TTL；
- 不在公共缓存中混入私有文档片段、摘要、嵌入或图邻居；
- 不用缓存命中掩盖中心服务故障或索引过期。

### 5.3 失效事件

文档新增、修订、撤回、删除、ACL 变更、角色变更、索引重建、数据版本更新和 `as_of` 规则变化都必须产生可传播的版本或失效事件。无法确认版本时绕过缓存并显式标注数据新鲜度。

## 6. 主动预测的后续接口

主动预测分两类，均不改变金融数值由确定性工具产生的规则：

1. **研究决策预测**：下一步可能需要的查询、工具、反证、图扩展和预取；
2. **金融风险预测**：由确定性模型、特征与回测产生，走既有研究和证据流程。

研究决策预测先以 **shadow mode** 收集建议，不直接改变上下文。记录：

- 当前状态与候选动作；
- 建议的工具/查询/证据；
- Agent 是否采纳；
- 是否产生新证据、重复调用或无效读取；
- 最终引用、覆盖、步数、token、延迟与人工评价。

只有经过固定评测集与在线消融证明收益，才允许自动预取或排序。预取仍受 ACL、PIT、预算和数据许可约束，不能为了“提前发现”访问未来或越权数据。

## 7. 可观测与评测

每个 run 记录结构化事件：

```text
run/step/session/project/as_of
research_state_version
tool + normalized params hash
data/index version
result count / coverage / missing / latency / bytes
evidence IDs / PIT grade / untrusted
context tokens / prune reason / cache result
suggestion source / adopted / cited
error kind / retry / fallback
```

评测至少覆盖：

- 精确查词、政策编号、年报长文、表格数值；
- 数据修订、重述、事件时间与可见时间；
- 多跳关系、冲突证据、撤回与删除；
- 权限越界、公共/私有混合检索和缓存隔离；
- 工具失败、索引未就绪、中心断连与部分数据源超时。

比较任务成功率、证据精确率/召回率、引用正确率、数值一致率、PIT 泄漏、越权、重复搜索、步数、token、P95 延迟与成本。指标必须附样本量与置信区间；无正样本或置信区间跨零时如实报告，不摆静态目标数。

## 8. 实施顺序

1. 统一证据信封、覆盖/缺口结构与事件字段；
2. 在现有 `prepareStep` 中注入可恢复的 ResearchState，替代只依赖消息历史和工作区清单；
3. 将 `find/read` 结果升级为 EvidencePacket，保留现有 8 动词与按需工具发现；
4. 建立离线轨迹回放与上下文消融基线；
5. 加入版本化缓存和权限失效；
6. 以影子模式试验下一步预测、图扩展、记忆压缩和预取；
7. 仅在评测通过后启用自动策略。

上下文策略、Prompt、模型槽、工具注册表和索引版本继续纳入 `harness_fingerprint`，保证论文消融与问题回放能区分“模型变化”和“上下文供给变化”。
