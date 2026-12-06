# 4 方法论及技术

## 4.3 跨境金融风险预警技术

### （1）跨境金融风险预警智能体的总体架构“感知—记忆—反思—决策”四大模块

- **源文件**：`slide-x-alertagent-four-modules.png`（第 33 页）
- **页脚信息**：广东财经大学 葛福婷 | 方向1 跨境金融风险管理 | 4 方法论及技术 | 2026-11-25 | 33
- **图标与图形元素说明**：
  - 图8 整体名称为 **X-AlertAgent**（背景带浅色水印 `ISEC 2026`）。
  - 内部含多种数据与图表微型图标：多模态数据图标（📄 文档、🔊 音频波形、🖼️ 图像、🎬 视频播放框）、风险变动明细数据表格缩略图、风险走势及预警效能曲线坐标图（红色曲线与拐点标注：`风险预警（温和）`、`风险持续加剧（预警：建议）`）。

---

### 一、图8 大语言模型赋能的跨境金融风险预警智能体流程图（多主体）

```mermaid
flowchart TB
    subgraph CORE["X-AlertAgent 核心协同闭环"]
        direction TB
        M1["① 市场情报"]
        M2["② 记忆模块"]
        M3_S["③ 浅层反思"]
        M3_D["③ 深层反思"]
        M4_T["④ 增强工具"]
        M4_D["④ 决策制定"]

        M1 --> M2
        M2 --> M3_S
        M2 --> M3_D
        M3_S --> M2
        M3_D --> M2
        M1 --> M4_D
        M3_S --> M4_D
        M3_D --> M4_D
        M4_T --> M3_S
        M4_T --> M4_D
        M2 --> M4_D
    end

    subgraph MI["① 市场情报（感知模块）"]
        direction LR
        MI_NEW["最新跨境多模态数据<br/>（文档/音频/图像/视频）"] --> MI_SUM1(("总结"))
        MI_SUM1 --> Q_REG["政府查询"]
        MI_SUM1 --> Q_INS["机构查询"]
        MI_SUM1 --> Q_INV["投资者查询"]
        Q_REG & Q_INS & Q_INV -->|"查询文本"| DIV_VEC(("多样化检索<br/>（并行向量检索）"))
        DIV_VEC --> MI_HIS["历史跨境多模态数据<br/>（文档/音频/图像/视频）"]
        MI_HIS --> MI_SUM2(("总结"))
        MI_SUM2 --> R_REG["监管情报摘要"]
        MI_SUM2 --> R_INS["机构情报摘要"]
        MI_SUM2 --> R_INV["投资者情报摘要"]
    end

    subgraph MEM["② 记忆模块"]
        direction LR
        MEM_MI["市场情报 → MI 记忆"]
        MEM_LLR["浅层反思 → LLR 记忆"]
        MEM_HLR["深层反思 → HLR 记忆"]
    end

    subgraph LLR["③ 浅层反思"]
        direction TB
        LLR_D["跨境金融风险变动（时序明细表）<br/>+ 文本描述：短期/中期/长期风险变动<br/>+ 多模态信号（文档/音频/图像/视频）"] --> LLR_NODE(("浅层反思"))
        LLR_Q["查询文本（政府/机构/投资者）"] --> LLR_VEC(("多样化检索"))
        LLR_VEC --> LLR_TOPK["查询TopK（历史相似数据模式）"] --> LLR_NODE
        LLR_NODE --> LLR_OUT["短期 / 中期 / 长期反思结果"]
    end

    subgraph HLR["③ 深层反思"]
        direction TB
        HLR_HIST["历史行动及推理<br/>Day t 政府行为 + 推理过程<br/>Day t 机构行为 + 推理过程<br/>Day t 投资者行为 + 推理过程<br/>+ 风险走势及预警效能曲线（T-60, T-15, T-1, T）"] --> HLR_NODE(("深层反思"))
        HLR_NODE --> HLR_OUT["反思结果"]
        HLR_NODE --> HLR_Q["查询文本（政府/机构/投资者）"]
        HLR_Q --> HLR_VEC(("多样化检索"))
        HLR_VEC --> HLR_TOPK["查询TopK（历史相似经验案例）"] --> HLR_NODE
    end

    subgraph TOOLS["④ 增强工具"]
        direction LR
        T_INFO["辅助信息：专业指导、市场情绪"]
        T_AGENT["辅助智能体：风险测度、压力测试、技术指标"]
    end

    subgraph DEC["④ 决策制定"]
        direction LR
        D_IN["监管目标 / 机构目标 / 投资者偏好"] --> D_BOX["决策"]
        D_BOX --> D_OUT["各自行动及推理"]
    end

    MI -.-> M1
    MEM -.-> M2
    LLR -.-> M3_S
    HLR -.-> M3_D
    TOOLS -.-> M4_T
    DEC -.-> M4_D
```

---

### 二、右侧框架说明

- **输入与前序研究衔接**
  - `4.1` 多模态风险因子、原始证据
  - `4.2` VaR、ES及风险状态
- **关键运行模块**
  - `感知 → 记忆 → 反思 → 决策`
- **结构化预警输出**
  - 风险等级、主体建议、触发因子、证据索引及待复核事项
