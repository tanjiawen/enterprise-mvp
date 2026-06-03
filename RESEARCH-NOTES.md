# lark-channel-bridge 完整研究笔记

> 研究对象：https://github.com/zarazhangrui/lark-coding-agent-bridge
> 仓库：lark-channel-bridge v0.2.1
> 本地路径：`/tmp/lark-coding-agent-bridge`（已挂载到 Cowork 可见区）
> 研究日期：2026-06-03

## 1. 一句话定位

把**飞书/Lark 消息**桥到**本地 CLI 编程 agent**（Claude Code / Codex CLI）的轻量 bot。一条命令启动、扫码绑定、然后在飞书里和本机的 Claude/Codex 对话。

不是简单"飞书 → 子进程"——它是一套完整的"消息接入层 + agent 抽象层 + 权限策略层 + 流式卡片渲染层 + 多 profile 管理 + OS daemon 集成"。

## 2. 量化指标

| 指标 | 数值 |
|---|---|
| `src/` 下 .ts 文件 | **98** |
| `src/` 总行数 | **19,634** |
| `tests/` 下 .test.ts 文件 | **85**（unit 47 / integration 35 / process 2 / static 1） |
| `tests/` 总行数 | **16,992**（test : src ≈ 0.87 : 1） |
| 依赖 | 8 个 production deps，6 个 dev deps（零 tel、零 metric、零 dashboard 库） |
| Node | >= 20.12.0 |
| 平台 | macOS（launchd）/ Linux（systemd）/ Windows（schtasks）三平台一码 |
| License | MIT |
| 关键词 | feishu, lark, claude, claude-code, codex, cli, channel, bridge |

最大单文件是 `src/commands/index.ts`（**1935 行**）—— 飞书内 `/xxx` 斜杠命令的中央分发器。Runner-up 是 `src/bot/channel.ts`（**1157 行**）——主消息循环。

## 3. 顶层目录结构

```
src/
├── agent/          # 多 agent 抽象层（核心创新点）
│   ├── claude/     # ClaudeCodeAdapter
│   ├── codex/      # CodexAdapter + argv/binary/jsonl
│   ├── capability.ts   # profile → capability 描述
│   ├── types.ts        # AgentAdapter / AgentEvent / AgentRun 协议
│   ├── preflight.ts    # 启动前自检（binary 存在、版本）
│   └── bridge-system-prompt.ts  # 注入给 agent 的运行时约定
├── bot/            # 飞书 IM 接入层
│   ├── channel.ts          # 1157 行主消息循环
│   ├── active-runs.ts      # 活跃 run 注册表（带 pause/resume）
│   ├── pending-queue.ts    # debounce 合并
│   ├── process-pool.ts     # 并发限流
│   ├── comments.ts         # 云文档评论处理
│   ├── quote.ts            # 引用消息抓取
│   ├── reaction.ts         # "Typing" 表情
│   ├── run-flow.ts         # run 启动前流程
│   ├── wizard.ts           # 首次扫码注册
│   └── ...
├── card/           # 流式卡片渲染（重要子系统）
│   ├── run-state.ts        # 203 行纯函数 reducer
│   ├── run-renderer.ts     # RunState → 飞书 Card JSON
│   ├── text-renderer.ts    # RunState → markdown
│   ├── dispatcher.ts       # 卡片按钮回调路由
│   ├── callback-auth.ts    # 按钮回调的 HMAC 签名
│   └── ...
├── cli/            # CLI 子命令实现
│   ├── commands/{start,service,profile,secrets,migrate,ps}.ts
│   ├── index.ts            # commander 注册
│   └── preflight.ts        # lark-cli 检测
├── config/         # 配置（schema / store / keystore / 加密）
│   ├── profile-schema.ts   # 246 行 zod-style 校验
│   ├── permissions.ts      # 286 行 access mode ↔ Claude/Codex 映射
│   ├── keystore.ts         # App Secret 加密存储
│   └── ...
├── core/           # 基础设施
│   ├── logger.ts           # 681 行结构化日志 + AsyncLocalStorage traceId
│   └── telemetry.ts        # 可选 opt-in 遥测（默认全 noop）
├── daemon/         # OS 服务集成
│   ├── launchd.ts / systemd.ts / schtasks.ts
│   └── service-adapter.ts  # 平台无关的 ServiceAdapter 接口
├── lark-cli/       # bridge 绑定 lark-cli 的配置投影
│   └── profile-projection.ts
├── media/          # 附件下载 / 缓存
├── observability/  # 必需遥测事件列表
├── platform/       # 跨平台原语
│   ├── atomic-write.ts     # 写文件:tmp+rename+fsync+mode 0o600
│   └── spawn.ts            # cross-spawn 包装 + env 合并
├── policy/         # 策略（access / run / workspace / fingerprint）
├── runtime/        # 运行引擎
│   ├── run-executor.ts     # 315 行 run 生命周期
│   ├── profile-runtime.ts  # 734 行 profile 解析
│   ├── registry.ts         # 进程注册表
│   ├── locks.ts            # 文件锁
│   └── errors.ts
├── session/        # 会话状态
│   ├── store.ts            # sessions.json (atomic 0600)
│   ├── catalog.ts          # agent-aware 会话索引
│   ├── codex-history.ts    # Codex thread 扫描
│   └── jcs.ts              # JCS (RFC 8785) canonical JSON
├── commands/       # 飞书内 /xxx 斜杠命令（1935 行的庞然大物）
├── workspace/      # 工作空间存储
└── utils/
```

## 4. 核心架构：一张图说话

```
                            ┌────────────────────────────────────┐
                            │     飞书 IM (WS / Lark SDK)        │
                            │  message / cardAction / comment    │
                            │  reconnecting / reconnected / err  │
                            └────────────┬───────────────────────┘
                                         │
                          ┌──────────────▼──────────────┐
                          │  bot/channel.ts (主循环)    │
                          │   - 接入 → intakeMessage    │
                          │   - chatModeCache.resolve   │
                          │   - PendingQueue (debounce) │
                          │   - tryHandleCommand        │
                          └──────┬──────────────┬───────┘
                                 │              │
              ┌──────────────────▼──┐      ┌────▼─────────────────┐
              │ commands/ 斜杠命令  │      │ run-flow 启动一次 run │
              │ /new /cd /ws /stop  │      │  cwd 解析 + 策略评估 │
              │ /status /config...  │      │  + session resume    │
              └─────────────────────┘      └────┬─────────────────┘
                                                 │
                          ┌──────────────────────▼──────────────────┐
                          │   runtime/run-executor.ts (核心调度)    │
                          │   - 申请 ActiveRuns.reserve(scope)     │
                          │   - 申请 ProcessPool.acquire (限流)     │
                          │   - 调用 AgentAdapter.run              │
                          │   - EventFanout 多订阅者扇出           │
                          │   - post-done exit grace (2000ms)      │
                          └──────────────────────┬──────────────────┘
                                                 │
                          ┌──────────────────────▼──────────────────┐
                          │   agent/ 抽象层 (AgentAdapter 协议)    │
                          │                                          │
                          │  ClaudeAdapter   CodexAdapter            │
                          │  ─────────────   ─────────────           │
                          │  -p 传 prompt    stdin 注入 prompt        │
                          │  --append-...    --output last-message   │
                          │    system-prompt                         │
                          │  stdout: stream-json   stdout: jsonl     │
                          │  yield → translateEvent → AgentEvent     │
                          └──────────────────────┬──────────────────┘
                                                 │
              ┌──────────────────────────────────▼──────────────────┐
              │   card/run-state.ts (203 行纯函数 reducer)         │
              │   AgentEvent[]  →  reduce  →  RunState              │
              │   RunState → renderCard → 飞书 CardKit 2.0 JSON    │
              │   RunState → renderText → markdown                 │
              │                                                    │
              │   terminal ∈ running/done/interrupted/error/idle_  │
              │   timeout                                          │
              │   footer ∈ thinking/tool_running/streaming/null    │
              └────────────────────────────────────────────────────┘
```

**关键不变量**：从 `AgentEvent` 流入到卡片渲染**只有一条路径**（reducer），所以不论底层是 Claude 还是 Codex，飞书端看到的是同一种卡片形态。

## 5. 最有价值的几个设计

### 5.1 AgentAdapter 协议（agent/types.ts）

`AgentAdapter` 接口只有 6 个方法，**完整的协议边界**：

```ts
export interface AgentAdapter {
  readonly id: string;
  readonly displayName: string;
  isAvailable(): Promise<boolean>;
  checkAvailability?(): Promise<AgentAvailability>;
  prepareRun?(opts): Promise<void>;
  run(opts): AgentRun;
  setBotIdentity?(identity): void;
}

export interface AgentRun {
  readonly runId: string;
  readonly events: AsyncIterable<AgentEvent>;
  stop(): Promise<void>;
  waitForExit(timeoutMs): Promise<boolean>;
}

export type AgentEvent =
  | { type: 'system'; sessionId?; threadId?; cwd?; model? }
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'tool_use'; id; name; input }
  | { type: 'tool_result'; id; output; isError }
  | { type: 'usage'; inputTokens?; ...; costUsd? }
  | { type: 'done'; sessionId?; threadId?; terminationReason }
  | { type: 'error'; message; terminationReason };
```

事件类型是**判别联合**（discriminated union by `type`），下游 reducer 用 `switch (evt.type)` 收口。

### 5.2 Reducer 驱动的卡片状态机（card/run-state.ts）

```ts
export interface RunState {
  blocks: Block[];                          // text / tool 块
  reasoning: { content; active };           // 思考（隐藏但可显示）
  footer: FooterStatus;                     // thinking / tool_running / streaming
  terminal: 'running' | 'done' | 'interrupted' | 'error' | 'idle_timeout';
  errorMsg?: string;
  idleTimeoutMinutes?: number;
}

export function reduce(state: RunState, evt: AgentEvent): RunState { ... }
export function markInterrupted(state): RunState
export function markIdleTimeout(state, minutes): RunState
export function finalizeIfRunning(state): RunState
```

- **纯函数 reducer**：测试容易、回放容易、调试容易
- **三种修饰函数**（markInterrupted / markIdleTimeout / finalizeIfRunning）覆盖收尾的边角场景
- **同一个 state 被两种 renderer 消费**（card / text / markdown），由 channel.ts 的 `replyMode` 配置选

### 5.3 EventFanout 多订阅者（runtime/run-executor.ts:242-311）

```ts
class EventFanout {
  // 单 source stream → 多 subscriber，每个 subscriber 拿独立的 index
  // 单 pump() 后台任务，读 source 推进 buffer
  // 每个 subscriber.next() 检查自己已读 index，没新事件就 wait
  // 终态（done/error）触发 onDone 清理
}
```

这个 fanout 设计让**一个 run 的事件**可以同时被：(1) 卡片渲染器消费 (2) 日志记录 (3) session 记录 (4) 用量统计 订阅，且互不干扰。比简单的 `for await` 多次遍历 stream 优雅。

### 5.4 Codex 二进制 pin（agent/codex/binary.ts）

Codex 是个闭源 CLI，所以它**不能**像 Claude 那样信任 `--permission-mode` 配置。它用 OS 级 fingerprint 防替换：

```ts
export interface CodexBinaryPin {
  binaryPath: string;
  realpath: string;        // 防 symlink swap
  version: string;         // 防版本替换
  sha256: string;          // 防二进制替换
  owner?: number;          // 防 owner 替换
  mode?: number;           // 防权限放宽
}
```

每次 run 前 `verifyCodexBinaryPin()` 跑全字段比对，任一不匹配直接 `SpawnFailed`。`CodexBinaryPinDriftError` 区分了 5 种 drift 码，每个映射到用户可读诊断。

### 5.5 Policy 链（policy/）

**四层**，从粗到细：

| 层 | 文件 | 决定 |
|---|---|---|
| 1. access | `policy/access.ts` | 这个 sender 能不能跟 bot 说话？(`canUseDm` / `canUseGroup` / `canRunAdminCommand`) |
| 2. workspace | `policy/workspace.ts` | cwd 是不是合法（不是 `/`、不是 home、不是系统目录） |
| 3. run-policy | `policy/run-policy.ts` | 一次 run 该用什么 access / sandbox / permission mode |
| 4. fingerprint | `policy/fingerprint.ts` | 算一个 SHA256-128bit 指纹绑 cwd+sandbox+access+codexHome，**用于 callback 按钮的合法签名验证** |

最后一条很关键：用户点飞书卡片上的按钮时，bridge 校验按钮 value 里的 `bridge_token` 是用这个 fingerprint 算的。如果用户换了工作目录或改了权限策略，老的按钮立刻失效。

### 5.6 必测的"static 架构契约"（tests/static/contracts.test.ts）

这是我最喜欢的一个模式——**用字符串匹配源码来强制架构规则**：

```ts
// 规则 1: bot/ 和 card/ 绝不能 import agent/codex
expect(read(file)).not.toMatch(/agent\/codex/);

// 规则 2: config/schema.ts 不能含"空名单=全允许"的旧逻辑
expect(schema).not.toMatch(/if \(!list \|\| list\.length === 0\) return true;/);

// 规则 3: session/workspace/callback 三个 store 必须用 writeFileAtomic + 0o600
expect(source).toContain('writeFileAtomic');
expect(source).toContain('mode: 0o600');
expect(source).not.toMatch(/\bwriteFile\(/);
```

**架构的"宪法测试"**——比 code review 强（机器判定）、比架构图强（活代码）。可以直接借鉴到 enterprise-mvp。

### 5.7 atomic write + 0600 mode

每个写状态文件的 store（session、workspace、callback-nonce）都走 `platform/atomic-write.ts`：

1. `mkdir -p` 父目录
2. 写 `.tmp-<pid>-<ts>-<rand>` 临时文件
3. fsync 临时文件
4. chmod 0600
5. `rename` 到目标（带 EPERM/EBUSY 重试）
6. 尝试 fsync 父目录（best-effort）
7. 失败时清理 .tmp

保证：(a) 永不写半截文件 (b) 权限永远是 0o600 (c) 写失败的临时文件不污染。

### 5.8 AsyncLocalStorage 透传 traceId（core/logger.ts）

```ts
const als = new AsyncLocalStorage<LogContext>();

// 入口
await withTrace({ chatId, msgId }, async () => {
  // ... 任何深度的 log.* 自动带上 traceId
  log.info('flush', 'start', { scope, batchSize });
});
```

比手动传 `ctx` 参数干净多了。日志行是 JSONL，结构化好查。

### 5.9 Optional telemetry 钩子（core/telemetry.ts）

默认**完全 noop**（连 dependency 都不引入）。要监控时，设个环境变量：

```bash
LARK_CHANNEL_TELEMETRY_MODULE=my-telemetry-pkg lark-channel-bridge start
```

包要 default-export 一个 `AdapterFactory` 函数。**adapter 抛错自动降级 noop，绝不阻塞主流程**。这种"按需插拔、不污染默认行为"的设计非常克制。

### 5.10 ServiceAdapter 跨 OS（daemon/service-adapter.ts）

3 个平台 × 13 个方法 = 39 个方法签名，但**只有一个 interface**：

```ts
export interface ServiceAdapter {
  platformName: string;
  fileExists(): boolean;
  isRunning(): boolean;
  install(): Promise<void>;
  start(): ServiceResultLike;
  stop(): ServiceResultLike;
  restart(): ServiceResultLike;
  deleteFile(): Promise<void>;
  waitUntilStopped(timeoutMs?): Promise<boolean>;
  describeStatus(): string;
  parseStatus(text): { pid?; lastExit? };
  // ...
}
```

CLI 层 `start / stop / status / restart` 全是平台无关调用。`getServiceAdapter(profile)` 根据 `process.platform` 工厂返回。

## 6. 跟 enterprise-mvp 的逐项对比

| 维度 | lark-channel-bridge | enterprise-mvp（你的） |
|---|---|---|
| **Agent 抽象** | `AgentAdapter` 协议 + 2 个实现（Claude / Codex） | 单一 pi 进程，没抽象层 |
| **流式 UI** | 飞书 CardKit 2.0 流式卡片 + reducer 状态机 | 纯文本，依赖 pi 自己渲染 |
| **事件模型** | 9 种 `AgentEvent` 判别联合，reducer 处理 | pi stdout 透传 |
| **配置系统** | Profile-based（多 profile + active profile） + 加密 keystore | 单 env 文件 |
| **访问控制** | 4 类（owner / admin / allowed-user / allowed-chat）+ 自动 owner 检测 | 无 |
| **工作空间** | 命名 workspace（`/ws save/use`）+ cwd realpath 校验 | 无（user 自行 cd） |
| **权限模式** | 3 档 (read-only / workspace / full) ↔ Claude mode ↔ Codex sandbox 三方映射 | 无 |
| **进程管理** | `ProcessPool` 限流 + `ActiveRuns` scope 锁 + 重连暂停 + 后台 daemon | 手起手停 |
| **OS 集成** | launchd / systemd / schtasks 三平台 daemon | 无 |
| **遥测** | 9 个 REQUIRED_OBSERVABILITY_EVENTS 强制 + 可选 opt-in 钩子 | 自定义 `logRequest` ring buffer |
| **静态契约测试** | `tests/static/contracts.test.ts` 强制架构规则 | 无（**你刚加的 ND-SPC 是个类似思路**） |
| **原子写 + 0600** | `platform/atomic-write.ts` 全覆盖 | 直接 `writeFile` |
| **PI 规范遵循** | 不适用（独立项目） | **强**（`erasableSyntaxOnly`、`as const satisfies`、AbortSignal 全套） |
| **Code style 工具** | tsup + TypeScript，**没有 biome/prettier/eslint** | Biome 2.3.5 |
| **多语言** | 中英双语 README（`README.md` + `README.zh.md`） | 单中文（待加英文版？） |
| **依赖数量** | 8 prod deps | 2 dev deps（biome、tsx） |
| **代码量** | 19,634 行 src / 16,992 行 test | 你的 ~3-5 千行级别 |

**enterprise-mvp 的优势**：
- 紧贴 PI 编码规范（`erasableSyntaxOnly`、`interface`、`as const satisfies readonly string[]`）
- Biome 强制格式化
- 已经有 ND-SPC 文档规范（`docs/ND-SPC.md` + 12 个 .spc + 预提交 hook）

**enterprise-mvp 可以借鉴的具体模式**（按优先级）：

1. **🔴 静态契约测试**（`tests/static/contracts.test.ts`）—— 你的 ND-SPC 思路可以升级成"机器检查 TS 文件含 SPC 必需的字段"。可以加在 `check:spc:strict` 里。
2. **🟠 AgentAdapter 协议** —— 如果未来想同时接 Gemini / Cursor / Aider，这就是必经之路。当前的 pi 调用直接耦合。
3. **🟡 atomic-write + 0600** —— 你 `proxy/server.ts` 写 `cache-stats.json` 和 `requests.jsonl` 没用 atomic + 0600。crash 中断可能写半截。
4. **🟡 AsyncLocalStorage traceId** —— 你 `query.ts` 现在 log 手动传 chatId。改成 ALS 透传能省一半 boilerplate。
5. **🟢 Profile 化** —— 你目前只支持单 profile（一个 bot = 一个 process）。如果用户想同时跑"开发用"和"工作用"两个 bot，得支持多 profile。
6. **🟢 流式卡片** —— 你现在是 `console.log` 透传，agent 体验上不如下游飞书端"实时流式更新"。

## 7. 文档 / 代码比例观察

lark-channel-bridge 的 README.md + README.zh.md 加起来 ~34 KB（两套 800+ 行）。比 enterprise-mvp 的 README 详细一倍以上。重点章节：

- "访问控制" 用了**整整一节**讲 3 类名单（user / chat / admin）+ owner/admin 两种豁免身份
- "权限模式" 用了**整整一节**讲 Bridge access ↔ Claude mode ↔ Codex sandbox 的三方映射
- "云文档评论" 用了**一节**讲 跟普通 IM 消息的差异
- "可遥测" 用了**一节**强调"默认 noop、opt-in 永不阻塞主流程"

写法特点：**把"为什么这么设计"写在文档里**，而不是"有什么参数可以配"。这跟 enterprise-mvp 的"代码逐行注释"风格互补——你们可以互相借鉴。

## 8. 我的研究方法记录

1. **结构扫描**：`find src -name "*.ts"` + `wc -l` 拿到模块/行数 → 锁定前 15 大文件 → 按目录语义聚类
2. **入口读取**：`README.zh.md` + `package.json` + `src/index.ts`（30 行 public export）→ 5 分钟看完全局
3. **核心抽象**：`agent/types.ts`（协议）→ `agent/capability.ts`（profile 描述）→ `agent/{claude,codex}/adapter.ts`（两个实现）→ 完整画出"事件从 CLI 流入到渲染"的链
4. **关键不变量**：`runtime/run-executor.ts`（315 行核心调度）→ `bot/active-runs.ts`（scope 锁）→ `bot/pending-queue.ts`（debounce）→ `bot/process-pool.ts`（限流）→ 看清 4 个并发原语如何协作
5. **横切关注**：`policy/`（4 层策略）→ `core/logger.ts`（traceId）→ `core/telemetry.ts`（opt-in 钩子）→ `platform/atomic-write.ts`（0600 原子写）→ 提取 5 个值得借鉴的横切设计
6. **测试策略**：`tests/static/contracts.test.ts` → 这是**最有创意的部分**，单独成节（§5.6）
7. **跨平台**：`daemon/service-adapter.ts`（3 平台一个接口）→ 顺路看 `cli/index.ts` 看 CLI 怎么注册

整个研究走完用了约 30 分钟工具调用（不算等待时间）。

## 9. 几个值得展开的小细节（待挖）

- `lark-cli/legacy-source-overlay.ts` —— 它怎么"绑定"lark-cli 的配置而不污染用户本机？
- `commands/index.ts` 1935 行 —— 内部怎么组织的？是不是个 anti-pattern？
- `session/jcs.ts` —— JCS (RFC 8785) 是干嘛的？为什么 fingerprint 要用 JCS 而不是普通 JSON.stringify？
- `agent/prompt.ts` —— 给 agent 注入的 prompt 怎么拼装的（`buildAgentPrompt`）？
- `media/cache.ts` —— 附件怎么 hash、去重、TTL 失效？

如果你想研究其中任何一块，告诉我具体哪个我接着挖。
