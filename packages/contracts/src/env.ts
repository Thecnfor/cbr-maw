import { z } from 'zod';

/**
 * CBR-MAW 全局环境变量契约（唯一真源）。
 *
 * 所有运行时（Electron main/utility/preload、CLI、MCP Server、测试脚手架）必须经此 Schema
 * 解析，禁止业务模块零散裸读 `process.env.*`（由 `pnpm arch:check` 强制校验）。
 */

export const FlagToggleSchema = z.enum(['auto', 'force', 'skip']);
export const BinaryToggleSchema = z.enum(['0', '1']);
export const ProfileModeSchema = z.enum(['prod', 'dev', 'demo', 'test']);
export const WelcomeStepSchema = z.enum(['welcome', 'appearance', 'model']);
export const SpaceIdSchema = z.enum([
  'ai',
  'situation',
  'investigation',
  'experiments',
  'library',
  'brainstorm',
  'doctor',
  'settings',
]);
export const DockModeSchema = z.enum(['auto', 'open', 'closed']);
export const LlmModeSchema = z.enum(['live', 'replay', 'mock']);
export const ThemeOverrideSchema = z.enum(['dark', 'light', 'system']);
export const TraceLevelSchema = z.enum(['off', 'summary', 'full', '0', '1']);
export const SearchProviderSchema = z.enum([
  'auto',
  'deepseek',
  'tavily',
  'brave',
  'exa',
  'searxng',
  'ledger_only',
]);

/**
 * 允许同步下发给沙箱渲染进程（`preload`）的脱敏 UI/开发开关。
 * 绝不包含任何密钥、Token 或内部文件系统路径。
 */
export const UiRuntimeFlagsSchema = z.object({
  profile: ProfileModeSchema.default('prod'),
  welcome: FlagToggleSchema.default('auto'),
  welcomeStep: WelcomeStepSchema.optional(),
  tutorial: FlagToggleSchema.default('auto'),
  space: SpaceIdSchema.optional(),
  asOf: z.string().optional(),
  theme: ThemeOverrideSchema.optional(),
  agentDock: DockModeSchema.default('auto'),
  llmMode: LlmModeSchema.default('live'),
  agentUiBridge: z.boolean().default(true),
  nonInteractive: z.boolean().default(false),
});

export type UiRuntimeFlags = z.infer<typeof UiRuntimeFlagsSchema>;

/** 完整服务端 / CLI / 桌面主进程环境变量 Schema。 */
export const CbrEnvSchema = z.object({
  // --- 运行时与路径 ---
  CBR_DATA_HOME: z.string().optional(),
  CBR_REPO_ROOT: z.string().optional(),
  CBR_PROFILE: ProfileModeSchema.optional(),
  CBR_IPC_SOCKET: z.enum(['auto', '1', '0']).default('auto'),
  CBR_SOCKET_PATH: z.string().optional(),
  CBR_MODEL_DIR: z.string().optional(),
  CBR_EMBEDDING: z.enum(['on', 'off']).default('on'),
  ELECTRON_RENDERER_URL: z.string().optional(),
  CBR_AUTH_ISSUER_URL: z.string().url().default('https://hydra.api.xrak.top'),
  CBR_AUTH_BASE_URL: z.string().url().default('https://auth.ops.xrak.top'),
  CBR_AUTH_CLIENT_ID: z.string().default('cbr-desktop'),
  CBR_AUTH_REDIRECT_URI: z.string().default('cbr-maw://auth/callback'),
  // 打包器注入的安装形态信号，供桌面主进程判定更新路径。
  APPIMAGE: z.string().optional(),
  PORTABLE_EXECUTABLE_DIR: z.string().optional(),

  // --- UI / 开发直达覆写（内存态生效，不污染持久化 store） ---
  CBR_WELCOME: FlagToggleSchema.default('auto'),
  CBR_WELCOME_STEP: WelcomeStepSchema.optional(),
  CBR_TUTORIAL: FlagToggleSchema.default('auto'),
  CBR_SPACE: SpaceIdSchema.optional(),
  CBR_AS_OF: z.string().optional(),
  CBR_THEME: ThemeOverrideSchema.optional(),
  CBR_AGENT_DOCK: DockModeSchema.default('auto'),
  CBR_DEVTOOLS: BinaryToggleSchema.default('0'),

  // --- Agent / LLM / 调试重放 ---
  CBR_LLM_MODE: LlmModeSchema.default('live'),
  CBR_DSML_MIDDLEWARE: BinaryToggleSchema.default('0'),
  CBR_AGENT_TRACE: TraceLevelSchema.default('off'),
  CBR_AGENT_TRACE_DIR: z.string().optional(),
  CBR_SEARCH_PROVIDER: SearchProviderSchema.default('auto'),
  SEARXNG_URL: z.string().optional(),
  CBR_NON_INTERACTIVE: BinaryToggleSchema.default('0'),
  CBR_AGENT_UI_BRIDGE: BinaryToggleSchema.default('1'),

  DEEPSEEK_BASE_URL: z.string().optional(),
  DEEPSEEK_MODEL: z.string().optional(),
  JEV_BASE_URL: z.string().optional(),
  JEV_MODEL: z.string().optional(),

  // --- 密钥字段（受 SecretEnvSchema 标记，严禁序列化进 uiFlags 或日志） ---
  DEEPSEEK_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  TYPESAFE_API_KEY: z.string().optional(),
  TAVILY_API_KEY: z.string().optional(),
  BRAVE_API_KEY: z.string().optional(),
  EXA_API_KEY: z.string().optional(),

  // --- 种子 / 烟测 / CI ---
  CBR_SEED_OBS: z.string().optional(),
  CBR_SEED_DOCS: z.string().optional(),
  SMOKE_CDP_PORT: z.coerce.number().int().positive().default(9333),
  SMOKE_CAMPAIGN: z.string().default('jpy-carry-2024'),
  SMOKE_AS_OF: z.string().default('2024-08-05T18:00:00+08:00'),
  SMOKE_KEEP: BinaryToggleSchema.default('0'),
  SMOKE_DRY: BinaryToggleSchema.default('0'),
  SMOKE_RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
});

export type CbrEnv = z.infer<typeof CbrEnvSchema>;

/** 敏感环境变量名清单，供脱敏、诊断展示和审计校验复用。 */
export const SECRET_ENV_KEYS = [
  'DEEPSEEK_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'TYPESAFE_API_KEY',
  'TAVILY_API_KEY',
  'BRAVE_API_KEY',
  'EXA_API_KEY',
] as const;

export type SecretEnvKey = (typeof SECRET_ENV_KEYS)[number];

/** 供 CLI / MCP / `DoctorView` 展示的环境变量分组元信息。 */
export interface EnvVarDescriptor {
  key: keyof CbrEnv;
  group: 'runtime' | 'ui_dev' | 'agent_llm' | 'secret' | 'smoke';
  description: string;
  secret?: boolean;
}

export const ENV_VAR_DESCRIPTORS: readonly EnvVarDescriptor[] = [
  {
    key: 'CBR_DATA_HOME',
    group: 'runtime',
    description: '单一数据根目录（默认 ~/.cbr；demo 配置隔离子目录）',
  },
  { key: 'CBR_PROFILE', group: 'runtime', description: '运行环境档案：prod | dev | demo | test' },
  {
    key: 'CBR_IPC_SOCKET',
    group: 'runtime',
    description: '本地 UDS/Named Pipe 开关（auto | 1 | 0），供 CLI/MCP 直连桌面',
  },
  { key: 'CBR_SOCKET_PATH', group: 'runtime', description: '显式覆盖本地 IPC Socket 路径' },
  { key: 'CBR_MODEL_DIR', group: 'runtime', description: '本地离线模型目录（ONNX 向量与 OCR 模型）' },
  { key: 'CBR_AUTH_ISSUER_URL', group: 'runtime', description: 'Hydra OIDC issuer 根地址' },
  { key: 'CBR_AUTH_BASE_URL', group: 'runtime', description: 'rak-auth 产品认证 API 根地址' },
  { key: 'CBR_AUTH_CLIENT_ID', group: 'runtime', description: 'CBR 桌面 public OIDC client ID' },
  { key: 'CBR_AUTH_REDIRECT_URI', group: 'runtime', description: 'CBR 桌面 OIDC 自定义协议回调' },
  { key: 'CBR_EMBEDDING', group: 'runtime', description: 'Rust 内核向量模型加载开关：on | off' },
  { key: 'CBR_WELCOME', group: 'ui_dev', description: '欢迎页门控覆写：auto | force | skip' },
  { key: 'CBR_WELCOME_STEP', group: 'ui_dev', description: '直达欢迎页步骤：welcome | appearance | model' },
  { key: 'CBR_TUTORIAL', group: 'ui_dev', description: '新手引导与清单门控：auto | force | skip' },
  {
    key: 'CBR_SPACE',
    group: 'ui_dev',
    description:
      '启动直达空间：ai | situation | investigation | experiments | library | brainstorm | doctor | settings',
  },
  { key: 'CBR_AS_OF', group: 'ui_dev', description: '临时锁定分析时点（ISO 日期或时间戳）' },
  { key: 'CBR_THEME', group: 'ui_dev', description: '临时主题覆写：dark | light | system' },
  { key: 'CBR_AGENT_DOCK', group: 'ui_dev', description: 'AI 协作停靠栏初始态：auto | open | closed' },
  { key: 'CBR_DEVTOOLS', group: 'ui_dev', description: '启动时自动打开 Chromium DevTools（0 | 1）' },
  { key: 'CBR_LLM_MODE', group: 'agent_llm', description: '模型运行模式：live | replay | mock' },
  { key: 'CBR_DSML_MIDDLEWARE', group: 'agent_llm', description: '启用 DSML 中间件解析（0 | 1）' },
  {
    key: 'CBR_AGENT_TRACE',
    group: 'agent_llm',
    description: '结构化 Agent 执行轨迹日志级别（off | summary | full，兼容 0 | 1）',
  },
  {
    key: 'CBR_AGENT_TRACE_DIR',
    group: 'agent_llm',
    description: '覆盖默认轨迹日志目录（默认 <dataHome>/traces）',
  },
  {
    key: 'CBR_SEARCH_PROVIDER',
    group: 'agent_llm',
    description: '实时搜索发现引擎（auto | deepseek | tavily | brave | exa | searxng | ledger_only）',
  },
  { key: 'SEARXNG_URL', group: 'agent_llm', description: '自托管 SearXNG 实例地址' },
  {
    key: 'CBR_NON_INTERACTIVE',
    group: 'agent_llm',
    description: '无头/CLI/MCP 非交互策略：禁止弹窗，L2 写操作进提案箱',
  },
  {
    key: 'CBR_AGENT_UI_BRIDGE',
    group: 'agent_llm',
    description: '允许本地 UDS CLI/MCP 联动读取/切换桌面 UI 状态（0 | 1）',
  },
  { key: 'DEEPSEEK_BASE_URL', group: 'agent_llm', description: '默认兼容推理网关地址' },
  { key: 'DEEPSEEK_MODEL', group: 'agent_llm', description: '默认主模型 ID' },
  { key: 'JEV_BASE_URL', group: 'agent_llm', description: 'JEV 决策层服务地址' },
  { key: 'JEV_MODEL', group: 'agent_llm', description: 'JEV 决策模型 ID' },
  { key: 'DEEPSEEK_API_KEY', group: 'secret', description: 'DeepSeek API Key', secret: true },
  { key: 'OPENAI_API_KEY', group: 'secret', description: 'OpenAI API Key', secret: true },
  { key: 'ANTHROPIC_API_KEY', group: 'secret', description: 'Anthropic API Key', secret: true },
  { key: 'TYPESAFE_API_KEY', group: 'secret', description: 'JEV 决策层 API Key', secret: true },
  { key: 'TAVILY_API_KEY', group: 'secret', description: 'Tavily Search API Key', secret: true },
  { key: 'BRAVE_API_KEY', group: 'secret', description: 'Brave Search API Key', secret: true },
  { key: 'EXA_API_KEY', group: 'secret', description: 'Exa Search API Key', secret: true },
  { key: 'SMOKE_CDP_PORT', group: 'smoke', description: '桌面烟测 CDP 调试端口（默认 9333）' },
  { key: 'SMOKE_DRY', group: 'smoke', description: '仅跑桥接与 sidecar 干跑烟测（0 | 1）' },
];
