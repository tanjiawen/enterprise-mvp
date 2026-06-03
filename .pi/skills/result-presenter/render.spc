---
kind: nd-spc
spec-version: "1.0"
source: render.ts
module: result-presenter CLI 入口
purpose: 命令行工具，从 stdin 读 JSON 搜索结果，按 --format 输出 markdown/html/console
status: stable
depends-on:
  - "node:readline (createInterface)"
  - "../../extensions/utils/result-formatter.ts (renderMarkdown/renderHtml/renderConsole, CrossResponse 类型)"
depended-by:
  - "Shell 管道（cat cross.json | node render.ts --format=markdown）"
size-lines: 47
last-reviewed: "2026-06-03"
---

# render.spc

## 概览

result-presenter skill 的 CLI 入口。
**本身不实现任何渲染逻辑**——委托给 `result-formatter.ts` 的 `renderMarkdown / renderHtml / renderConsole`。
从 stdin 读整段 JSON → 解析为 `CrossResponse` → 按 `--format` 参数选择渲染器 → 写 stdout。
仅作为 result-formatter 的命令行包装器存在，方便 shell 管道调用。

## 类型契约

无显式声明；`CrossResponse` 来自 `result-formatter.ts` 透传。

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| 默认 format | `"console"` | `--format=` 未指定时走 console 渲染 |

## 函数

### main(): Promise<void>
**契约**：CLI 主流程。
**流程**：
1. `process.argv.slice(2)` 解析 `--format=<markdown|html|console>`（默认 console）
2. `readline.createInterface({ input: stdin })` 逐行读 stdin → 拼接
3. `JSON.parse(raw)` → `CrossResponse`；失败 `console.error` + `process.exit(1)`
4. switch format：
   - `markdown` → `renderMarkdown(data)` 写 stdout
   - `html` → `renderHtml(data)` 写 stdout
   - `console` / 默认 → `renderConsole(data)` 写 stdout
5. 顶层 `main().catch` 兜底 → `console.error(err)` + `process.exit(1)`
**匹配上层**：被 shell 管道调用（`cat cross.json | render.ts --format=html`）。
**错误处理**：JSON 解析失败、main 抛错 → exit 1。

### default export
无（CLI 入口，无 PI 扩展注册）。

## 全局副作用

- `process.exit(1)` — 错误时退出
- `process.stdout.write` — 渲染结果输出
- `process.stderr` — 错误输出

无事件监听、无全局状态修改。

## 匹配上层

- **依赖的渲染器**：`result-formatter.ts` 的 3 个 render 函数
- **典型调用**：
  - `cat /tmp/cross.json | node render.ts --format=markdown > report.md`
  - `cat /tmp/cross.json | node render.ts --format=html > report.html`
  - `cat /tmp/cross.json | node render.ts` → 控制台输出

## 变更日志

- 2026-06-03：ND-SPC v1.0 初版

## 待办

- 暂无
