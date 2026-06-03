---
kind: nd-spc
spec-version: "1.0"
source: pi-cli.ts
module: PI 子进程 wrapper（print 模式）
purpose: spawn `node PI_BIN -p <prompt> --extension ×4 @image` 子进程，收集 stdout 返回
status: stable
depends-on:
  - "node:child_process (spawn, ChildProcess)"
  - "node:path (dirname)"
  - "node:url (fileURLToPath)"
  - "dotenv (config)"
  - "../../.pi/extensions/{providers,query,fetch,read-image}.ts (通过 --extension 加载)"
depended-by:
  - "feishu-bot/src/server.ts (handle() 调用 runPi)"
size-lines: 137
last-reviewed: "2026-06-03"
---

# pi-cli.spc

## 概览

每次飞书消息 → 一个 PI 子进程。Print 模式（`pi -p`）"发 prompt、收响应、退出"，无 RPC、无 event stream。
4 个扩展全部加载：`providers`（必填，注册 minimax-cn）+ `query`（三引擎搜索）+ `fetch`（URL 抓取）+ `read-image`（M3 读图）。
AbortSignal 透传：SIGTERM / SIGTERM → child.kill() + reject。
3 分钟超时（`PI_TIMEOUT_MS`）。

## 类型契约

无（无 interface / type 声明；返回类型为内联 `Promise<string>`）。

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `PI_BIN` | `process.env.PI_BIN ?? "<abs path>/pi-enterprise/.../cli.js"` | PI CLI 入口（绝对路径） |
| `PI_TIMEOUT_MS` | `180_000` | 单 turn 超时（3 min） |
| `PROVIDER` | `"minimax-cn"` | 强制 minimax-cn provider |
| `MODEL` | `"MiniMax-M3"` | 强制 M3 多模态模型 |
| `EXTENSION_NAMES` | `["providers", "query", "fetch", "read-image"] as const` | 4 个扩展全部加载 |

## 函数

### projectRoot(): string
**契约**：解析 enterprise-mvp 项目根目录。
**路径**：`pi-cli.ts → src/ → feishu-bot/ → enterprise-mvp/`（向上 3 层 `dirname`）。
**匹配上层**：被 `runPi` 调用，定位扩展绝对路径。
**错误处理**：纯路径运算，不抛错。

### runPi(prompt: string, images: readonly string[], signal: AbortSignal): Promise<string>
**契约**：spawn PI 子进程 → 收集 stdout → resolve；非零退出/超时/abort → reject。
**入参**：
- `prompt` — 文本 prompt
- `images` — 本地图片路径数组（`@file` 参数）
- `signal` — AbortSignal（来自 bot 全局 controller）
**出参**：`Promise<string>` — 助手响应文本
**副作用**：
- `spawn("node", [PI_BIN, "-p", prompt, ...flags, ...@images])`
- 透传 `process.env` + 强制注入 `MINIMAX_CN_API_KEY`
- 监听 `signal.abort` → `child.kill()`
- 180s `setTimeout` → `child.kill()`
**匹配上层**：被 `server.ts handle()` 调用，是 bot → PI 的唯一通道。
**错误处理**：
- `signal.aborted` pre-spawn → reject `Error("aborted before spawn")`
- 子进程 exit code ≠ 0 → reject `Error(stderr || "pi exited with code N")`
- 超时 → reject `Error("pi timeout after 180000ms")`
- abort → reject `Error("aborted")`
- `settled-flag` 保证 promise 只 settle 一次（避免 timeout + abort 双重触发）
**PI 强约束**：
- `args as const satisfies readonly string[]` — 不可变字符串字面量元组
- `env: NodeJS.ProcessEnv` — PI 风格（不用 `Record<string, string | undefined>`）
- `child.stdout?.on(...)` / `child.stderr?.on(...)` — 防御式可选链
- `{ once: true }` on abort listener — 避免监听器泄漏

## 全局副作用

- `dotenv.config()` — 模块加载时执行（读 `~/.env` / `./.env`）
- 子进程 spawn — 每条飞书消息一次

无 process.on() 事件监听（abort 监听在 runPi 内部，scope 限于该次 spawn）。

## 匹配上层

- **caller**: `feishu-bot/src/server.ts handle()`
- **下游**: PI 子进程 + 4 个扩展
- **环境变量要求**:
  - `MINIMAX_CN_API_KEY`（必需，providers 扩展依赖）
  - `PI_BIN`（可选，默认绝对路径）
  - `.env`（dotenv 加载）
- **超时边界**: 180s 上限 + AbortSignal 透传（SIGTERM → child.kill）
- **多模态**: `images: readonly string[]` → 末尾追加 `@path1 @path2 ...`（PI 嗅探 MIME）

## 变更日志

- 2026-06-03：print 模式重写（替换原 RPC 模式 + 5min Promise.race 超时）
- 2026-06-03：新增 4 个扩展全部加载（query/fetch/read-image/providers）
- 2026-06-03：新增 image 多模态支持（`@file` 参数）
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- 暂无
