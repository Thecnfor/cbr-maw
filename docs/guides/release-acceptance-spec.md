# 上线前最终联调验收规范

本规范定义 `X-AlertAgent (CBR-MAW)` 上线前的全链路、全功能、全门禁验收红线。所有条目均以真实运行结果、真实数据落库与真实 LLM 调用为依据，**严禁任何数据伪造、硬编码填充或绕过门禁**。

---

## 一、核心自主链路验收（链路 1 → 6）

### 链路 1：自主抓取数据（超严格全量门槛）

| 验收项 | 通过红线 | 验证方法 |
| --- | --- | --- |
| 启用源连通率 | `configs/sources.json` 中全部启用源 **100% 连通**（`probe` 全绿，`collect` 返回真实数据；不可达/停服源须修复解析器、走代理或替换为同口径真实公开源） | `cbr-collector probe` + 自动化脚本逐源验证 |
| 数值序列样本量 | 真实入库 DuckDB PIT 观测总行数 **≥ 100,000**，覆盖核心股/债/汇/宏观/跨境序列，无 `E_DATA_MISSING` 假填充 | 查询 `cbr-kernel` / DuckDB `observations` 表 |
| 真实新闻/政策/公告 | 真实去重入库 **≥ 2,000 篇**，含正文、`publish_time`、`available_at`，可被 `kb.search` / LanceDB 检索 | 查询 `cbr-kernel` 文档库 + `kb.search` 实测 |
| OSINT 浏览器抓取 | 安全域 B（`persist:osint`）无头 `BrowserWindow` + DOM 提取 + CDP 捕获跑通，内容夹入 `<untrusted_extract>` 并触发污点传播 | `fetch(browser)` 实测 + `smoke:aci` |

### 链路 2 → 3 → 4：双模式自主流转闭环

- **模式 A（事件驱动自动流水线）**：
  1. 采集入库事件 → 自动触发态势重算与增量分析（`situation` + `monitor/delta`）。
  2. 检测到风险异动 / 自动巡检命中 → 自动发起 R0–R5 研判（真实 LLM + 确定性工具回填，产出完整 `DecisionCard` 与 trace）。
  3. R5 研判完成 → 自动衔接并执行策略研究流水线（行动映射复核、`research/validation`、MediaTone、MoE 专家评估、8 维语义化、HLR 权重更新、`evidence-bundle` 归档），结果持久化并在「研究」空间可见。
- **模式 B（AI 工作台自然语言总指令自主编排）**：
  - 在 AI 工作台输入一条顶层任务指令，主控 Agent 自主完成「采集 → 态势分析 → R0–R5 研判 → 策略研究」工具链调用并落库同步到对应工作空间。

### 链路 5：论文实验（消融实验）实验臂（真实 LLM）

| 验收项 | 通过红线 |
| --- | --- |
| 实验臂覆盖 | `collaborative`、`independent`、`single` 全三臂 |
| 后端口径 | `backend === 'real_llm'`，`harness_fingerprint` 非空 |
| 样本规模 | 覆盖 **≥ 2 个历史危机档案**、**≥ 3 个 PIT 时点**，三臂均 `runs_failed === 0` |
| 指标完整性 | `l_action`、`governance_penalty`、`coordination_cost`、`legacy_signal_loss`、`draft_rejection_rate`、`evidence_gated_completion`、`ci_95` 均真实计算 |
| 导出与门禁 | `md` / `csv` / `latex` 导出完整；`pnpm eval:gates` 全绿（PIT 零泄露、无伪造数值、证据绑定、越权拦截） |

### 链路 6：蜂群头脑风暴研究

- **并发与合并**：多角色并发头脑风暴（真实 LLM + `p-limit` 并发控制），按 `task.id` 确定性合并黑板。
- **半透膜沙箱**：发言恒为 `hypothesis` 级，**绝不**自动污染主库、正式黑板或 L2 Wiki。
- **收件箱闭环**：选中带证据 URI 的洞见提为提案 → `ProposalInbox` 执行 PIT 硬校验 + JEV 预分拣 → 实测人工审批、驳回、回滚三态流转。

---

## 二、全工作空间、CLI/MCP 与安全基线清单

1. **8 个工作空间**：`AI 工作台`、`态势`、`研判`、`研究`、`资料库`、`群聊`、`诊断`、`设置` + `onboarding` / `tutorial`，真实 Electron 桌面端渲染无白屏、无未捕获异常、oRPC `MessagePort` 通信正常。
2. **A2UI 门卫**：字面数字与越权组件被拦截，仅 `ref("ev_xxx")` 放行。
3. **CLI 与 MCP Server**：`pnpm cbr env`、`pnpm cbr situation --as-of ...` 等核心命令正常；`pnpm mcp` stdio JSON-RPC `initialize` / `tools/list` / `resources/list` 及 9 工具调用正常。
4. **桌面安全基线**：`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、权限全拒、导航源精确比对、`window.open` 仅放行 https 外链、生产态 CSP、`safeStorage` 密钥代理、`persist:osint` 零 preload 隔离。

---

## 三、全量门禁与打包交付红线

发布前以下全部命令必须 **exit code = 0**：

```bash
pnpm contracts:sync && pnpm verify:contracts
pnpm typecheck && pnpm check && pnpm knip && pnpm arch:check
pnpm test && pnpm prompts:lint && pnpm prompts:test
pnpm smoke:aci && pnpm smoke:gateway && pnpm smoke:desktop
pnpm eval:gates
pnpm models:prefetch && pnpm build && pnpm package:desktop:linux
```

交付物包括：本验收规范、自动化验收脚本、完整验收报告（含实测数据与修复清单）以及 Linux 安装包产物（不自动 `git push` 或打发布 tag）。
