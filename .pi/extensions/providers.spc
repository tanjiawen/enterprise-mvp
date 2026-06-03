---
kind: nd-spc
spec-version: "1.0"
source: providers.ts
module: LLM providers 注册
purpose: 向 PI 注册自定义 LLM providers（minimax-cn / deepseek-cn / kimi-cn）
status: stable
depends-on:
  - "@earendil-works/pi-coding-agent (ExtensionAPI 类型)"
depended-by:
  - "pi-cli.ts (通过 --extension 加载，spawn 子进程时强制加载)"
  - "PI 主进程 (启动时按 --extension 注册)"
size-lines: 48
last-reviewed: "2026-06-03"
---

# providers.spc

## 概览

PI 扩展，提供自定义 LLM providers。`minimax-cn` 注册两个模型（M3 多模态 + M2.7 纯文本），
`deepseek-cn` 和 `kimi-cn` 仅声明 endpoint + api（未指定 models，走 provider 默认）。
不注册任何工具，纯配置模块。

## 类型契约

无（无 interface / type 声明）。

## 常量

无（provider 模型配置以字面量对象直接传给 `registerProvider`，不入命名常量）。

## 函数

### default export (pi: ExtensionAPI): void
**契约**：PI 扩展入口，注册 3 个 LLM providers。
**副作用**：
- `pi.registerProvider("minimax-cn", { ... M3, M2.7 })`
- `pi.registerProvider("deepseek-cn", { ... 默认模型 })`
- `pi.registerProvider("kimi-cn", { ... 默认模型 })`
**匹配上层**：被 PI 主进程在 `extensions/providers.ts` 加载时调用（无运行时调用）。

### provider 配置详情

#### minimax-cn
- `baseUrl`: `https://api.minimaxi.com/anthropic`（Anthropic 兼容协议）
- `apiKey`: `$MINIMAX_CN_API_KEY`（PI 解析 `$VAR` 为 `process.env.VAR`）
- `api`: `anthropic-messages`
- **M3 模型**：
  - `input: ["text", "image"]`（**多模态**）
  - `contextWindow: 1_000_000`（1M）
  - `maxTokens: 131_072`
  - `cost: input=0.6 / output=2.4 / cacheRead=0.12 / cacheWrite=0`
- **M2.7 模型**：
  - `input: ["text"]`（纯文本）
  - `contextWindow: 204_800`（200K）
  - `maxTokens: 131_072`

#### deepseek-cn
- `baseUrl`: `https://api.deepseek.com`
- `apiKey`: `$DEEPSEEK_API_KEY`
- `api`: `anthropic-messages`
- models: 留空，使用 provider 默认

#### kimi-cn
- `baseUrl`: `https://api.moonshot.cn/v1`
- `apiKey`: `$KIMI_API_KEY`
- `api`: `anthropic-messages`
- models: 留空，使用 provider 默认

**匹配上层**：`feishu-bot/src/pi-cli.ts` 通过 `--provider minimax-cn --model MiniMax-M3` 强制使用 M3 多模态。

## 全局副作用

无（仅在 PI 加载时注册 provider，不修改全局状态、不挂事件）。

## 匹配上层

- **PI 启动**：`--extension ${root}/.pi/extensions/providers.ts` 加载
- **pi-cli.ts spawn**：`--provider minimax-cn --model MiniMax-M3` 强制走 M3
- **环境变量要求**：`MINIMAX_CN_API_KEY`（必填）；`DEEPSEEK_API_KEY` / `KIMI_API_KEY`（预留）

## 变更日志

- 2026-06-03：M3 模型多模态字段 `input: ["text", "image"]` + 1M contextWindow
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- deepseek-cn / kimi-cn 的 models 字段未填，待实际使用前补全
