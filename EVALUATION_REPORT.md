# enterprise-mvp 代码评估报告

> 基于 pi-coding-standards、PI_PROGRAMMING_STRUCTURE、PROJECT_OVERVIEW 三份参考文档
> 评估日期：2026-06-02
> 评估范围：enterprise-mvp 全部源码（9个核心文件）

---

## 一、总体结论

enterprise-mvp 在**架构层面**对 PI 的扩展系统（ExtensionAPI）理解正确，核心扩展模式（registerProvider/registerTool/on 钩子/setActiveTools）使用规范，事件驱动思维到位。但在 **TypeScript 语法规范（erasableSyntaxOnly）** 和**并发安全**上有明确违规，需要修正后才能真正符合 PI 标准。

---

## 二、做得好的部分

### 2.1 扩展系统（Extension API）使用正确

所有扩展文件对 PI 的 ExtensionAPI 理解准确，使用方式符合规范：

- `fetch.ts` — 正确使用 `session_start` 钩子调用 `setActiveTools`，通过 `registerTool` 注册工具，TypeBox schema 格式正确
- `query.ts` — 正确使用 `beforeToolCall`/`afterToolCall` 拦截钩子，5 种意图分类通过 discriminated union 表达
- `providers.ts` — 正确调用 `pi.registerProvider`，provider config 结构符合预期
- `read-image.ts` — 工具注册规范，参数 schema 正确

### 2.2 工具定义结构标准

所有工具遵循 PI 的 ToolDefinition 模式：

```typescript
// fetch.ts — 标准工具定义
export const fetchTool: ToolDefinition = {
  name: "fetch",
  description: "...",
  parameters: FetchParamsSchema,
  execute: async (toolCallId, params, signal, onUpdate, ctx) => { ... }
}
```

每个字段（name/description/parameters/execute）都正确，execute 签名包含了 signal 参数。

### 2.3 Result 类型使用

`fetch.ts` 正确使用了 Result 类型进行错误处理：

```typescript
return {
  ok: false,
  error: {
    type: "timeout",
    message: `请求超时: ${url}`
  }
}
```

避免了 throw 错误，符合 PI 的错误处理规范。

### 2.4 Promise.allSettled 并行容错

`proxy/server.ts` 中搜索并发执行正确使用 `Promise.allSettled`：

```typescript
const results = await Promise.allSettled(
  enginePromises.map(p => p())
)
```

单引擎内部也正确处理了部分失败的情况。

### 2.5 事件驱动思维

query.ts 的 `analyze` 模式设计体现了 PI 的事件驱动思维——不是同步返回结果，而是通过 session 状态累积（module-level `searchCountThisTopic`）模拟多轮协作。

### 2.6 常量命名

使用了 `UPPER_SNAKE_CASE` 命名常量，如 `DEFAULT_TIMEOUT_MS`、`MINIMUM_SCORE_THRESHOLD`、`DEFAULT_TOP_N`，符合规范。

### 2.7 类型与 interface 的选择

大多数场景正确使用了 `interface` 定义对象契约，用 `type` 定义联合/函数类型。例如：

```typescript
interface FetchResponse { ... }
type FetchError = { type: "timeout" | "network" | "parse"; ... }
```

---

## 三、需要修正的问题

### 3.1 最高优先级：参数属性（Parameter Properties）— 违反 erasableSyntaxOnly

**违规文件：**
- `proxy/server.ts`
- `feishu-bot/src/server.ts`
- `feishu-bot/src/rpc-client.ts`

**问题代码示例（proxy/server.ts）：**

```typescript
export class SearchProxyServer {
  constructor(
    private readonly config: SearchProxyConfig,   // ❌ 参数属性
    private readonly logger: Logger,               // ❌ 参数属性
    private readonly cache: Cache,                 // ❌ 参数属性
  ) {}
}
```

**PI 规范要求：**

```typescript
export class SearchProxyServer {
  private readonly config: SearchProxyConfig
  private readonly logger: Logger
  private readonly cache: Cache

  constructor(config: SearchProxyConfig, logger: Logger, cache: Cache) {
    this.config = config
    this.logger = logger
    this.cache = cache
  }
}
```

**影响范围：** 3 个文件，约 15+ 处参数属性使用。这是最明确的 erasableSyntaxOnly 违规。

---

### 3.2 高优先级：模块级可变状态（Concurrency Violation）

**违规文件：** `query.ts`

```typescript
// ❌ 模块级可变变量 — 多 session 并发时会互相干扰
let searchCountThisTopic = 0

export function resetSearchCount() {
  searchCountThisTopic = 0
}
```

PI 的扩展运行在共享进程空间中，多个并发 session 共用同一个模块实例。这与 Node.js cluster 模式或 RPC 模式下的多 tenant 场景不兼容。

**正确做法：** 通过 session state 存储，或使用 `ctx.session` 的扩展数据区域：

```typescript
// 在 session_start 钩子中初始化
pi.on("session_start", ({ session }) => {
  session.set("searchCount", 0)
})

// 在工具执行中使用
const count = session.get("searchCount") ?? 0
session.set("searchCount", count + 1)
```

---

### 3.3 高优先级：enum 使用

**违规文件：**
- `query.ts` — `enum SearchEngine`、`enum IntentType`
- `result-formatter.ts` — `enum ScoreTier`
- `proxy/server.ts` — `enum LogLevel`

**PI 规范要求：** 使用 `as const` 字符串字面量联合替代 enum：

```typescript
// ❌ 之前
enum SearchEngine { Google = "google", Bing = "bing" }

// ✅ 正确
const SEARCH_ENGINES = ["google", "bing"] as const
type SearchEngine = typeof SEARCH_ENGINES[number]
```

enum 在 JavaScript 运行时是一个可变的驻留对象，在 PI 的严格 TS 项目中禁止使用。

---

### 3.4 中优先级：hardcoded 路径

**违规文件：** `feishu-bot/src/rpc-client.ts`

```typescript
// ❌ hardcoded 路径
const PI_BIN = "/usr/local/bin/pi-coding-agent"
```

应该通过环境变量注入，或从配置文件读取。

---

### 3.5 中优先级：未传播 AbortSignal

**违规文件：** `proxy/server.ts`

`SearchProxyServer.search()` 方法接收了 `signal: AbortSignal` 参数，但部分内部异步操作未使用该 signal：

```typescript
async search(query, signal) {
  const timeout = setTimeout(..., 10000)  // ❌ 未用 signal
  // 应该使用 signal.aborted 检查，或 signal.throwIfAborted()
}
```

---

### 3.6 中优先级：RPC 模式下的 env key 手动删除

**违规文件：** `feishu-bot/src/rpc-client.ts`

```typescript
// ❌ 手动删除 env keys
delete process.env.ANTHROPIC_API_KEY
delete process.env.OPENAI_API_KEY
delete process.env.GEMINI_API_KEY
```

PI 的 RPC 模式本身支持通过启动参数或配置文件注入模型凭证，不需要在 client 侧手动删除环境变量。这种做法反而可能导致其他组件（logging、metrics）初始化时 env 读取失败。

---

### 3.7 低优先级：未使用 discriminated union 表达多态返回

**违规文件：** `result-formatter.ts`

```typescript
// ❌ 所有情况返回同一结构
function renderConsole(crossResponse: CrossResponse): string {
  if (crossResponse.source === "single") {
    // ...
  } else if (crossResponse.source === "merged") {
    // ...
  }
}
```

应该使用 discriminated union：

```typescript
type SingleResponse = { source: "single"; results: Result[] }
type MergedResponse = { source: "merged"; mergedResults: MergedResult[] }
type CrossResponse = SingleResponse | MergedResponse
```

这样 TypeScript 可以在每个分支中自动收窄类型，不需要手动类型断言。

---

### 3.8 低优先级：未使用 declaration merging 扩展 CustomAgentMessages

如果需要向 PI 的 agent 注入自定义消息类型（如飞书卡片的特定格式），PI 推荐使用 declaration merging：

```typescript
declare module "pi-framework" {
  interface CustomAgentMessages {
    "feishu/card": FeishuCardMessage
  }
}
```

目前 `feishu-bot` 未使用此模式，而是直接替换了 `message_update` 的渲染行为。如果后续需要与 PI 核心事件深度集成，可能会有冲突。

---

## 四、各项评分

| 维度 | 评分 | 说明 |
|---|---|---|
| ExtensionAPI 使用规范度 | ★★★★☆ | 核心扩展模式正确，钩子使用规范 |
| erasableSyntaxOnly 合规 | ★★☆☆☆ | 参数属性大量使用，enum 未消除 |
| 类型系统使用 | ★★★★☆ | interface/type 区分总体正确，discriminated union 有遗漏 |
| 错误处理 | ★★★★☆ | Result 类型使用正确 |
| 并发安全 | ★★☆☆☆ | 模块级可变状态是严重隐患 |
| 工具定义规范 | ★★★★★ | ToolDefinition 结构完全正确 |
| Provider 注册规范 | ★★★★☆ | 基本正确，config 结构可进一步对齐 |
| 飞书集成架构 | ★★★☆☆ | 功能完整，但 env 处理和 hardcoded 路径需要修正 |

---

## 五、修正优先级建议

**立即修复（阻断性）：**
1. **参数属性 → 显式赋值**：proxy/server.ts、feishu-bot 两文件，3 处，约 15+ 个字段
2. **模块级可变状态 → session state**：query.ts 的 `searchCountThisTopic`

**短期修复：**
3. **enum → string literal union**：3 个文件，4 个 enum
4. **hardcoded 路径 → 环境变量**：rpc-client.ts

**中期改进：**
5. **AbortSignal 传播**：proxy/server.ts 内部 timeout
6. **discriminated union 完善**：result-formatter.ts

---

## 六、总结

enterprise-mvp 的**设计思路和架构选择高度符合 PI 规范**：ExtensionAPI 使用准确，工具定义标准，Result 类型和 Promise.allSettled 等模式都正确。最大的问题是 TypeScript 语法层面的 **erasableSyntaxOnly 违规**（参数属性 + enum），以及一个 **并发安全漏洞**（模块级可变状态）。

这两个问题都是 PI 源码中明确禁止的模式，如果不修正，长期来看会在 PI 的 CI 检查（`npm run check`）中失败，也会在多 session 并发场景下产生难以调试的状态污染。

修正工作量预计：约 2-3 小时，可以逐文件处理。