---
kind: nd-spc
spec-version: "1.0"
source: conversation.ts
module: 飞书会话上下文持久化
purpose: 跨轮保留飞书用户/群组的多轮对话历史，写入 JSON 文件供下次构造 prompt 注入；超过阈值时自动压缩最旧历史
status: stable
depends-on:
  - "node:fs/promises (readFile, writeFile, mkdir)"
  - "node:path (join, dirname)"
  - "node:url (fileURLToPath)"
  - "./server.js (消费 makeKey / load / append / formatHistory / maybeCompress, 注入 summarize 闭包)"
depended-by:
  - "server.ts (消息处理主循环：load 注入 prompt, append 入历史, maybeCompress 触发压缩)"
size-lines: 246
last-reviewed: "2026-06-03"
---

# conversation.spc

## 概览

为飞书 bot 提供"多轮对话上下文"持久化能力。每个 (chat_type, chat_id, sender_id) 三元组对应一份 JSON 文件，存于 `feishu-bot/data/conversations/<sanitized-key>.json`。在 `server.ts` 收到消息、调 `pi -p` 之前读出，append 在调完之后、回复成功时。

## §1 — 模块说明

> 见 `conversation.ts` 文件顶部 JSDoc。核心不变量：
> - 同 key 的 read-modify-write 由 `withLock` 串行化
> - 图片只存 `[图片]` / `[图片: <caption>]` 占位符，bytes 不入历史
> - 注入历史时按 80K 字符粗估截断，给 system prompt + 工具输出留缓冲

## §2 — 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `IDLE_TTL_MS` | `24 * 60 * 60 * 1000` | 24h idle 视为新会话；读时检查 `Date.now() - lastActive` |
| `MAX_TURNS` | `30` | 单会话最多保留 turns 硬上限（压缩失败兜底） |
| `MAX_HISTORY_CHARS` | `80_000` | 注入到 pi prompt 的历史总字符数上限（粗估 token） |
| `COMPRESS_THRESHOLD` | `20` | turns > 这个数就触发 maybeCompress |
| `COMPRESS_BATCH` | `10` | 触发压缩时，把最旧的多少 turns 喂给 LLM 做摘要 |

## §3 — Types

### Role
**契约**：`"user" | "assistant" | "summary"`
- `"user"` / `"assistant"` — 真实用户消息 / 助手回复
- `"summary"` — LLM 生成的早期历史摘要（由 `maybeCompress` 写入）

### Turn
**契约**：`{ role: Role, content: string, ts: number /* ms */ }`
**匹配上层**：
- `"user"` / `"assistant"` → 与 `pi -p` prompt 注入的 "用户/助手" 行直接对应
- `"summary"` → 历史摘要 turn（由 `maybeCompress` 生成，格式化为 `[对话历史摘要]\n...`）

### ConvData (private)
**契约**：JSON 序列化结构
```ts
{
  key: string,        // 原始 key（非 sanitized）
  turns: Turn[],      // 追加序，旧在前
  lastActive: number  // ms timestamp，append 时刷新
}
```
**不导出**（仅模块内 + JSON 序列化需要）。

## §4 — 路径解析

### dataDir(): string (private)
**契约**：解析 `feishu-bot/data/conversations/` 绝对路径。
**实现**：`path.dirname(fileURLToPath(import.meta.url))` 拿 `src/` 或 `dist/`，再上一层拿 `feishu-bot/` 根。
**Why**：dev (tsx 加载 .ts) 与 prod (node dist/server.js) 两种模式下，feishu-bot 根都是 `dirname(dirname(import.meta.url))`，行为一致。
**匹配上层**：被 `load` / `append` 内部调用，调用前不要求目录已存在——`append` 内会 `mkdir -p`。

### sanitizeForFilename(key: string): string
**契约**：非 `[a-zA-Z0-9_.-]` 字符 → `_`。
**导出**：是（pi 风格——`internal helper` 也会 export 便于测试）。
**匹配上层**：仅用于拼文件路径，不动 JSON 内的 `key` 字段。

## §5 — 锁

### locks: Map<string, Promise<unknown>> (private, module-level)
**Why**：进程内锁，跨请求保留；重启清空，in-memory only。

### withLock<T>(key: string, fn: () => Promise<T>): Promise<T> (private)
**契约**：同 key 的 read-modify-write 串行化。
**实现**：内存 `Map<key, Promise>`，新 promise = `prev.then(fn)`，存的是 `next.catch(() => undefined)` 让后续 caller 不会被前一次的失败 reject 阻塞。
**Why**：两个并发请求对同一文件 read-modify-write 会互相覆盖。
**匹配上层**：`append` 和 `maybeCompress` 都用。`load` 不持锁——读到的可能是稍旧的版本，无一致性要求。

## §6 — Internal load (无锁)

### emptyConv(key: string): ConvData (private)
**契约**：构造一个空 conv（`turns: []`, `lastActive: now`）。

### loadInternal(key: string): Promise<ConvData> (private)
**契约**：裸读（无锁）。stale (24h idle) 直接返回空 conv；`ENOENT` 返回空 conv；其他 IO 错误抛错。
**匹配上层**：被 `load`（对外）和 `append`（持锁）调用。

## §7 — Public API

### makeKey(chatType: "dm" | "group", chatId: string, senderId: string): string
**契约**：拼出 `${chatType}:${chatId}:${senderId}`。
**匹配上层**：被 `server.ts` dispatcher 在收到消息时调。

### load(key: string): Promise<ConvData>
**契约**：对外读。stale → 空 conv；ENOENT → 空 conv；其他错误抛。
**匹配上层**：被 `server.ts` 在调 `pi -p` 之前调，turns 传给 `formatHistory`。

### append(key: string, role: Role, content: string): Promise<void>
**契约**：追加一条 turn，自动截到 `MAX_TURNS`，刷新 `lastActive`，写盘。
**副作用**：
1. `withLock` 排队
2. `mkdir -p` data dir（首次写时建）
3. `writeFile` 覆盖整份 JSON
**错误处理**：IO 错误透传，caller 决定降级。
**匹配上层**：被 `server.ts` 在 pi 成功返回后调两次（user + assistant 各一次）。

### formatHistory(turns: readonly Turn[]): string
**契约**：把 turns 拼成 pi prompt 的一段前缀。空 history 返回 `""`。
**输出格式**：
```
## 历史对话
用户: ...
助手: ...
[对话历史摘要]
...

## 当前消息
```
**截断策略**：从最新往最旧累加 `content.length + 5`，超 `MAX_HISTORY_CHARS` 时丢弃更早的。
**Why 末尾留 "## 当前消息\n"**：caller 直接拼 `${prefix}${userText}` 即可，分隔符在 prefix 里。
**Role 渲染**：`user` / `assistant` 渲染为 `用户: ...` / `助手: ...`；`summary` 渲染为 `[对话历史摘要]\n<content>`（保留摘要原内容）。
**匹配上层**：被 `server.ts` 在调 `pi -p` 之前与 `userText` 拼接。
**测**：`test/conversation.test.ts` §formatHistory 覆盖空 / 单条 / 交替 / summary / 截断。

### maybeCompress(key: string, summarize: (turns) => Promise<string>, signal: AbortSignal): Promise<void>
**契约**：自动压缩历史。当 `turns.length > COMPRESS_THRESHOLD` 时触发。
**流程**：
1. `withLock` 排队（同 append，保证原子性）
2. 读最新数据，`turns.length <= 20` 直接返回
3. 取前 `COMPRESS_BATCH` (=10) turns → `toCompress`，其余 → `remaining`
4. 检查 abort → 返回
5. 调 caller 提供的 `summarize(toCompress)` → 返回 `summary` 字符串
   - summarize 抛错 → catch，打 warn，**不压缩**直接返回（下次再试）
   - 返回空 → 打 warn，**不压缩**直接返回
6. 构造 `summary` turn (`role: "summary"`)，替换旧 turns
7. 写盘
**副作用**：
- 同 key 的后续 append / maybeCompress 会排队
- 文件 IO 一次（writeFile 整份）
- 调一次外部 LLM（通过 caller 注入的 `summarize`）
**Why 锁内调 LLM**：避免"压缩期间另一个 append 写入"的竞态；同 key 并发本来就不高（runChain 串行），可接受。
**匹配上层**：被 `server.ts` 在 `append(key, "assistant", reply)` 之后调。`summarize` 由 `server.ts` 的 `buildSummarizer(signal)` 构造，内部调 `runPi`。

## 全局副作用

- 模块级 `locks: Map<string, Promise>`：进程内锁，跨请求保留（重启清空，in-memory only）

## 匹配上层

- **数据目录**：`feishu-bot/data/conversations/`（首次 append 时 `mkdir -p` 自动建）
- **磁盘格式**：`JSON.stringify(data, null, 2)`，UTF-8
- **运行入口**：`server.ts` 收到消息 → `makeKey` → `load` → `formatHistory` → `runPi` → 成功后 `append` × 2 → `maybeCompress`(超阈值时把最旧 10 轮压成 1 条 summary)
- **测试**：`feishu-bot/test/conversation.test.ts` 覆盖 §3 / §4 / §7 中的纯函数（makeKey / sanitizeForFilename / formatHistory）

## 变更日志

- 2026-06-03：ND-SPC v1.0 初版（新增模块，配合 server.ts 多轮上下文功能）
- 2026-06-03：§N 编号小节化（对齐 agent.md 铁律 §1）
- 2026-06-03：导出 `sanitizeForFilename`（pi 风格，internal helper 也可被测试访问）

## 待办

- 暂无
