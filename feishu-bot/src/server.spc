---
kind: nd-spc
spec-version: "1.0"
source: server.ts
module: 飞书 WebSocket 入口
purpose: 接收飞书消息，转发给 pi 子进程执行，结果回发飞书；提供 ack-then-result 交互与 per-user-per-group 多轮上下文
status: stable
depends-on:
  - "@larksuiteoapi/node-sdk (lark.Client / WSClient / EventDispatcher)"
  - "./pi-cli.js (runPi)"
  - "./conversation.js (makeKey, load, formatHistory, append, maybeCompress, type Turn)"
  - "node:fs/promises (mkdir, unlink, writeFile)"
  - "node:crypto (randomUUID)"
depended-by:
  - "start.sh (tsc → node dist/server.js, 读 PID_FILE 强杀旧进程)"
  - "feishu 用户 (间接通过飞书 WebSocket)"
size-lines: 435
last-reviewed: "2026-06-03"
---

# server.spc

## 概览

飞书 WS 长连接入口。每条用户消息走 `parseEvent` → ack 立即回复 → `load` 上下文 → `handle` → `append` 入库的端到端流程。
多模态：image 消息从飞书 CDN 下载到 `/tmp/feishu-bot/{uuid}.img`，转 `@file` 参数交给 pi（PI 嗅探 MIME）。
上下文：每条消息按 `<chatType>:<chatId>:<senderId>` 拉历史拼到 prompt 前；图片以占位符入历史。
`runChain` 串行化单进程内的并发请求，避免日志交错和 API 限流。
SIGTERM / SIGINT 通过全局 `AbortController` 取消在飞的子进程和 Feishu 发送。

## §1 — 模块说明

> 见 `server.ts` 文件顶部 JSDoc。核心不变量：
> - 飞书事件 → parseEvent → 判别联合；malformed 一律 `null` 静默丢弃
> - 端到端流程 ack → load → handle → append × 2 → maybeCompress
> - PID 文件在 WS 连上后写入，对齐 proxy 风格
> - runChain 串行化所有 turn（保护日志 + API 限流）

## §2 — 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `PID_FILE` | `"/tmp/enterprise-mvp-feishu.pid"` | WS 连上后写入本进程 PID；start.sh 下次启动时读这个文件强杀旧进程，对齐 proxy 现有做法 |

## §3 — Types

### FeishuImMessageV1 (interface, private)
**契约**：飞书 `im.message.receive_v1` 事件原始 payload 的最小子集（**不导出**）。
**字段**：
- `sender.sender_id.{open_id|user_id|union_id}?: string`（按优先级取，缺失则 "unknown"）
- `message.message_id?: string`
- `message.chat_id?: string`
- `message.chat_type?: "p2p" | "group" | string`（解析时归一为 `"dm"` / `"group"`）
- `message.message_type?: string`（`"text"` / `"image"`）
- `message.content?: string`（JSON-encoded 字符串）
**匹配上层**：与 lark SDK 的 `EventDispatcher` 回调签名直接对应；只取需要的字段。

### ParsedFeishuEvent (判别联合, private)
**契约**：经 `parseEvent` 类型守卫清洗后的合法事件，按 `kind` 字段分发（**不导出**）。
- `{kind: "text", chatId, chatType, senderId, text}` — 文本消息
- `{kind: "image", chatId, chatType, senderId, messageId, imageKey, caption}` — 图片消息（caption 为图片的文本说明，可空）
**匹配上层**：与 dispatcher 后续流程严格对应；`chatType` 已归一、`senderId` 已 fallback。
**PI 强约束**：判别联合而非继承（erasableSyntaxOnly 要求）。

## §4 — 全局异常处理

模块加载即生效（不在 main 内）：

- `process.on("uncaughtException", ...)` — 致命错误 `process.exit(1)`
- `process.on("unhandledRejection", ...)` — 同上

main 内生效：

- `process.on("SIGTERM", ...)` — `controller.abort()`
- `process.on("SIGINT", ...)` — `controller.abort()`
- `runChain` 串行 Promise 链（避免日志交错 + API 限流）

## §5 — Config

| 名称 | 值 | 用途 |
|---|---|---|
| `APP_ID` / `APP_SECRET` | `process.env.FEISHU_APP_ID/SECRET` | 缺一则 `process.exit(1)` 立即退出 |
| `TEMP_IMAGE_DIR` | `"/tmp/feishu-bot"` | 图片中转目录；文件后缀用 `.img`，PI 嗅探二进制内容判定 MIME |
| `IMAGE_DEFAULT_PROMPT` | `""`（空串） | 用户发图片无文本时**不**注入额外 prompt（PI 自身从 `@file` 拿图片） |

## §6 — Helpers

### getMessageType(data: unknown): string | undefined
**契约**：从原始事件中提取 `message_type`，malformed 时返回 `undefined`。
**匹配上层**：被 dispatcher 用于决定是否打印 `unsupported type` 日志。
**错误处理**：不做类型守卫，只做安全的 optional chain 提取。

### parseEvent(data: unknown): ParsedFeishuEvent | null
**契约**：类型守卫，把飞书原始 payload 转为判别联合。malformed / 空文本 / 不支持类型返回 `null`。
**入参**：`unknown` — 任何来自 dispatcher 的数据
**出参**：合法的 `ParsedFeishuEvent` 或 `null`
**副作用**：无
**匹配上层**：被 `im.message.receive_v1` dispatcher 直接调用。
**错误处理**：`JSON.parse` 失败 fall-through 返回 `null`，不抛错。

### sendMsg(chatId: string, text: string, signal: AbortSignal): Promise<void>
**契约**：发送文本到飞书会话。
**副作用**：调 `feishu.im.message.create` API。
**AbortSignal**：call 前检查 `signal.aborted`，已 abort 则直接 `console.warn` 返回，不发起 API。
**匹配上层**：被 `handle()` 成功路径 / 空回复兜底 / 异常兜底 三处调用。
**错误处理**：lark SDK 错误透传给 caller（`handle()` 内部 try/catch 兜底）。

### downloadImage(messageId: string, imageKey: string, signal: AbortSignal): Promise<string>
**契约**：下载飞书图片到本地临时文件。
**副作用**：
1. `mkdir -p /tmp/feishu-bot`
2. `feishu.im.messageResource.get` 拉取二进制
3. `writeFile` 写入 `TEMP_IMAGE_DIR/{uuid}.img`
**入参**：`messageId` / `imageKey` / `signal`
**出参**：本地文件路径字符串
**AbortSignal**：3 处检查 — pre-call、下载中、下载完成后 unlink 后抛错。
**匹配上层**：被 image 事件分支调用，路径传给 `handle()`。
**错误处理**：网络错误透传，不降级；abort 后抛 `Error("aborted ...")`。

### cleanupImages(paths: readonly string[]): Promise<void>
**契约**：best-effort unlink 一组临时文件。
**副作用**：逐个 `unlink`，失败 `catch(() => undefined)` 静默。
**匹配上层**：被 `handle()` 的 `finally` 调用——保证临时图片必清。
**错误处理**：所有失败吞掉。

### buildSummarizer(signal: AbortSignal): (turns: readonly Turn[]) => Promise<string>
**契约**：构造一个 `maybeCompress` 用的 summarizer 闭包。
**入参**：`turns` — 需要被压缩的旧 turns
**出参**：摘要字符串
**流程**：
1. 把 turns 拼成 "用户: ..." / "助手: ..." / "[摘要] ..." 行
2. 拼 prompt："请将以下对话历史压缩为简洁的中文摘要，保留关键事实（名字/数字/决定）、用户偏好、未完成任务和上下文关系。不超过 200 字。"
3. 调 `runPi(prompt, [], signal)` → trim
**匹配上层**：被 text / image 两条路径的 dispatcher 调，注入给 `maybeCompress`。
**错误处理**：抛错 / 返回空都透传给 `maybeCompress`——后者会打 warn 并跳过本次压缩，下次再试。

## §7 — Handler

### handle(chatId: string, userText: string, imagePaths: readonly string[], signal: AbortSignal): Promise<string | null>
**契约**：单条消息端到端处理。返回 reply 文本（成功）或 `null`（空回复 / 错误 / abort）。
**Why 返回 `string | null` 而不是 void**：dispatcher 需要根据 reply 是否成功决定是否入历史。
**流程**：
1. `runPi(userText, imagePaths, signal)` → reply（trim）
2. abort 早返回 `null`（带 `console.warn`）
3. reply 为空 → 发送兜底 `（助手未返回内容）` + 返回 `null`
4. `sendMsg(chatId, reply, signal)` + 返回 reply
5. 任何错误 → 发送 `❌ Agent 处理失败: <message>` + 返回 `null`
6. `finally` → `cleanupImages(imagePaths)`
**AbortSignal**：每步都检查 `signal.aborted`，已 abort 则提前返回。
**匹配上层**：被 dispatcher 的 text / image 两条路径调用，reply 由 dispatcher 决定是否入历史。
**错误处理**：捕获全部异常转为用户可见消息，不抛出。
**PI 强约束**：传 `readonly string[]`（避免外部 mutate），`signal` 逐层透传。

## §8 — Main

`main()` 流程：

1. `console.log("[boot] Feishu bot starting (print mode)...")` + `appId`
2. 创建全局 `AbortController`，注册 SIGTERM / SIGINT 监听
3. 初始化 `runChain = Promise.resolve()`
4. `new lark.EventDispatcher({loggerLevel: warn})`
5. 注册 `im.message.receive_v1`，两条路径并行：
   - **text** 路径：
     1. `sendMsg("✅ 已收到,正在处理...")` — ack 立即
     2. `load(key)` + `formatHistory(turns)` → prefix
     3. `handle(chatId, prefix + text, [], signal)` → reply
     4. `reply !== null` 时 `append(key, "user", text)` + `append(key, "assistant", reply)`
     5. `maybeCompress(key, buildSummarizer(signal), signal)` — turns > 20 时自动把最旧 10 条压成 1 条 summary
   - **image** 路径：
     1. `downloadImage(messageId, imageKey, signal)` → 本地路径
     2. `sendMsg("✅ 已收到图片,正在处理...")` — ack 立即
     3. 占位符：有 caption → `[图片: caption]`，否则 `[图片]`
     4. `load(key)` + `formatHistory(turns)` → prefix
     5. `handle(chatId, prefix + IMAGE_DEFAULT_PROMPT, [path], signal)` → reply
     6. `reply !== null` 时 `append(key, "user", userTurn)` + `append(key, "assistant", reply)`
     7. `maybeCompress(key, buildSummarizer(signal), signal)`
   - **catch** 路径：发送 `❌ 处理失败: <message>`（不写入历史，避免污染）
6. `new lark.WSClient({...}).start({eventDispatcher: dispatcher})`
7. `await writeFile(PID_FILE, String(process.pid), "utf8")` — 写 PID
8. `console.log("[boot] Feishu WS connected (pid=${process.pid}), waiting for messages...")`

**Key 构造**：`makeKey(event.chatType, event.chatId, event.senderId)` —— `chatType` 由 `parseEvent` 把 `p2p`/`group` 归一为 `dm`/`group`，`senderId` 从 `sender.sender_id.{open_id|user_id|union_id}` 按优先级取。

**失败不入历史**：无论是 pi 报错、abort、还是 catch 兜底，turn 都不写入；只有 `reply !== null` 才记。这一规则让"模型崩了"或"用户发错了"不会被永久记住。

入口失败由 `main().catch(err => process.exit(1))` 兜底。

### FeishuImMessageV1 (interface)
**契约**：飞书 `im.message.receive_v1` 事件原始 payload 的最小子集。
**字段**：
- `sender.sender_id.{open_id|user_id|union_id}?: string`（按优先级取，缺失则 "unknown"）
- `message.message_id?: string`
- `message.chat_id?: string`
- `message.chat_type?: "p2p" | "group" | string`（解析时归一为 `"dm"` / `"group"`）
- `message.message_type?: string`（`"text"` / `"image"`）
- `message.content?: string`（JSON-encoded 字符串）
**匹配上层**：与 lark SDK 的 `EventDispatcher` 回调签名直接对应；只取需要的字段。

### ParsedFeishuEvent (判别联合)
**契约**：经 `parseEvent` 类型守卫清洗后的合法事件，按 `kind` 字段分发。
- `{kind: "text", chatId, chatType, senderId, text}` — 文本消息
- `{kind: "image", chatId, chatType, senderId, messageId, imageKey, caption}` — 图片消息（caption 为图片的文本说明，可空）
**匹配上层**：与 dispatcher 后续流程严格对应；`chatType` 已归一、`senderId` 已 fallback。
**PI 强约束**：判别联合而非继承（erasableSyntaxOnly 要求）。

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `IMAGE_DEFAULT_PROMPT` | `"[用户发送了一张图片,请分析其内容并用中文回复]"` | 用户发图片无文本时的兜底 prompt |
| `TEMP_IMAGE_DIR` | `"/tmp/feishu-bot"` | 图片中转目录；文件后缀用 `.img`，PI 嗅探二进制内容判定 MIME |
| `APP_ID` / `APP_SECRET` | `process.env.FEISHU_APP_ID/SECRET` | 缺一则 `process.exit(1)` 立即退出 |
| `PID_FILE` | `"/tmp/enterprise-mvp-feishu.pid"` | WS 连上后写入本进程 PID；start.sh 下次启动时读这个文件强杀旧进程，对齐 proxy 现有做法 |

## 函数

### getMessageType(data: unknown): string | undefined
**契约**：从原始事件中提取 `message_type`，malformed 时返回 `undefined`。
**匹配上层**：被 dispatcher 用于决定是否打印 `unsupported type` 日志。
**错误处理**：不做类型守卫，只做安全的 optional chain 提取。

### parseEvent(data: unknown): ParsedFeishuEvent | null
**契约**：类型守卫，把飞书原始 payload 转为判别联合。malformed / 空文本 / 不支持类型返回 `null`。
**入参**：`unknown` — 任何来自 dispatcher 的数据
**出参**：合法的 `ParsedFeishuEvent` 或 `null`
**副作用**：无
**匹配上层**：被 `im.message.receive_v1` dispatcher 直接调用。
**错误处理**：`JSON.parse` 失败 fall-through 返回 `null`，不抛错。

### sendMsg(chatId: string, text: string, signal: AbortSignal): Promise<void>
**契约**：发送文本到飞书会话。
**副作用**：调 `feishu.im.message.create` API。
**AbortSignal**：call 前检查 `signal.aborted`，已 abort 则直接 `console.warn` 返回，不发起 API。
**匹配上层**：被 `handle()` 成功路径 / 空回复兜底 / 异常兜底 三处调用。
**错误处理**：lark SDK 错误透传给 caller（`handle()` 内部 try/catch 兜底）。

### downloadImage(messageId: string, imageKey: string, signal: AbortSignal): Promise<string>
**契约**：下载飞书图片到本地临时文件。
**副作用**：
1. `mkdir -p /tmp/feishu-bot`
2. `feishu.im.messageResource.get` 拉取二进制
3. `writeFile` 写入 `TEMP_IMAGE_DIR/{uuid}.img`
**入参**：`messageId` / `imageKey` / `signal`
**出参**：本地文件路径字符串
**AbortSignal**：3 处检查 — pre-call、下载中、下载完成后 unlink 后抛错。
**匹配上层**：被 image 事件分支调用，路径传给 `handle()`。
**错误处理**：网络错误透传，不降级；abort 后抛 `Error("aborted ...")`。

### cleanupImages(paths: readonly string[]): Promise<void>
**契约**：best-effort unlink 一组临时文件。
**副作用**：逐个 `unlink`，失败 `catch(() => undefined)` 静默。
**匹配上层**：被 `handle()` 的 `finally` 调用——保证临时图片必清。
**错误处理**：所有失败吞掉。

### buildSummarizer(signal: AbortSignal): (turns: readonly Turn[]) => Promise<string>
**契约**：构造一个 `maybeCompress` 用的 summarizer 闭包。
**入参**：`turns` — 需要被压缩的旧 turns
**出参**：摘要字符串
**流程**：
1. 把 turns 拼成 "用户: ..." / "助手: ..." / "[摘要] ..." 行
2. 拼 prompt："请将以下对话历史压缩为简洁的中文摘要，保留关键事实（名字/数字/决定）、用户偏好、未完成任务和上下文关系。不超过 200 字。"
3. 调 `runPi(prompt, [], signal)` → trim
**匹配上层**：被 text / image 两条路径的 dispatcher 调，注入给 `maybeCompress`。
**错误处理**：抛错 / 返回空都透传给 `maybeCompress`——后者会打 warn 并跳过本次压缩，下次再试。

### handle(chatId: string, userText: string, imagePaths: readonly string[], signal: AbortSignal): Promise<string | null>
**契约**：单条消息端到端处理。返回 reply 文本（成功）或 `null`（空回复 / 错误 / abort）。
**Why 返回 `string | null` 而不是 void**：dispatcher 需要根据 reply 是否成功决定是否入历史。
**流程**：
1. `runPi(userText, imagePaths, signal)` → reply（trim）
2. abort 早返回 `null`（带 `console.warn`）
3. reply 为空 → 发送兜底 `（助手未返回内容）` + 返回 `null`
4. `sendMsg(chatId, reply, signal)` + 返回 reply
5. 任何错误 → 发送 `❌ Agent 处理失败: <message>` + 返回 `null`
6. `finally` → `cleanupImages(imagePaths)`
**AbortSignal**：每步都检查 `signal.aborted`，已 abort 则提前返回。
**匹配上层**：被 dispatcher 的 text / image 两条路径调用，reply 由 dispatcher 决定是否入历史。
**错误处理**：捕获全部异常转为用户可见消息，不抛出。
**PI 强约束**：传 `readonly string[]`（避免外部 mutate），`signal` 逐层透传。

## 全局副作用

模块加载即生效（不在 main 内）：

- `process.on("uncaughtException", ...)` — 致命错误 `process.exit(1)`
- `process.on("unhandledRejection", ...)` — 同上

main 内生效：

- `process.on("SIGTERM", ...)` — `controller.abort()`
- `process.on("SIGINT", ...)` — `controller.abort()`
- `runChain` 串行 Promise 链（避免日志交错 + API 限流）

## 启动入口

`main()` 流程：

1. `console.log("[boot] Feishu bot starting (print mode)...")` + `appId`
2. 创建全局 `AbortController`，注册 SIGTERM / SIGINT 监听
3. 初始化 `runChain = Promise.resolve()`
4. `new lark.EventDispatcher({loggerLevel: warn})`
5. 注册 `im.message.receive_v1`，两条路径并行：
   - **text** 路径：
     1. `sendMsg("✅ 已收到,正在处理...")` — ack 立即
     2. `load(key)` + `formatHistory(turns)` → prefix
     3. `handle(chatId, prefix + text, [], signal)` → reply
     4. `reply !== null` 时 `append(key, "user", text)` + `append(key, "assistant", reply)`
     5. `maybeCompress(key, buildSummarizer(signal), signal)` — turns > 20 时自动把最旧 10 条压成 1 条 summary
   - **image** 路径：
     1. `downloadImage(messageId, imageKey, signal)` → 本地路径
     2. `sendMsg("✅ 已收到图片,正在处理...")` — ack 立即
     3. 占位符：有 caption → `[图片: caption]`，否则 `[图片]`
     4. `load(key)` + `formatHistory(turns)` → prefix
     5. `handle(chatId, prefix + IMAGE_DEFAULT_PROMPT, [path], signal)` → reply
     6. `reply !== null` 时 `append(key, "user", userTurn)` + `append(key, "assistant", reply)`
     7. `maybeCompress(key, buildSummarizer(signal), signal)`
   - **catch** 路径：发送 `❌ 处理失败: <message>`（不写入历史，避免污染）
6. `new lark.WSClient({...}).start({eventDispatcher: dispatcher})`
7. `await writeFile(PID_FILE, String(process.pid), "utf8")` — 写 PID
8. `console.log("[boot] Feishu WS connected (pid=${process.pid}), waiting for messages...")`

**Key 构造**：`makeKey(event.chatType, event.chatId, event.senderId)` —— `chatType` 由 `parseEvent` 把 `p2p`/`group` 归一为 `dm`/`group`，`senderId` 从 `sender.sender_id.{open_id|user_id|union_id}` 按优先级取。

**失败不入历史**：无论是 pi 报错、abort、还是 catch 兜底，turn 都不写入；只有 `reply !== null` 才记。这一规则让"模型崩了"或"用户发错了"不会被永久记住。

入口失败由 `main().catch(err => process.exit(1))` 兜底。

## 匹配上层

- **start.sh**：`npx tsc` 编译 → `node dist/server.js`（screen 持久化进程）
- **环境变量**：`FEISHU_APP_ID`, `FEISHU_APP_SECRET` 缺一不可
- **日志**：`enterprise-mvp/logs/feishu.log`（`>> 追加`）
- **进程标识**：`screen` session 名 `enterprise-mvp-feishu`
- **上游**：`pi-cli.ts.runPi` — 子进程入口，spawn `node PI_BIN -p ...`
- **下游**：飞书 Open Platform（im.message / im.messageResource API）

## 变更日志

- 2026-06-03：print 模式重写（原 RPC 模式 timeout 频发）
- 2026-06-03：新增多模态（image 下载 + `@file` 参数 + M3 模型）
- 2026-06-03：ND-SPC v1.0 初版
- 2026-06-03：新增 ack-then-result 交互（先发"已收到"，再调 pi，最后回结果）
- 2026-06-03：新增 per-user-per-group 多轮上下文（key = `<chatType>:<chatId>:<senderId>`，持久化到 `data/conversations/`，24h idle / 30 turns 截断）
- 2026-06-03：parseEvent 扩展 `senderId` / `chatType` / image `caption`
- 2026-06-03：handle() 改返回 `string | null`，由 dispatcher 决定是否入历史
- 2026-06-03：新增自动压缩——turns > 20 时把最旧 10 轮喂给 LLM 总结成 ≤200 字，存为 `role: "summary"` 替换那批；压缩失败/为空则跳过，下次再试

## 待办

- 暂无
