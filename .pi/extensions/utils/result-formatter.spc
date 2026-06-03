---
kind: nd-spc
spec-version: "1.0"
source: result-formatter.ts
module: 搜索结果专业呈现引擎
purpose: 把 CrossResponse 渲染为 3 种格式（Markdown / HTML / Console），供不同场景使用
status: stable
depends-on: []  # 无运行时依赖（仅 Date.toLocaleString）
depended-by:
  - ".pi/extensions/query.ts (doSearch 调用 renderConsole summaryOnly)"
  - ".pi/skills/result-presenter/render.ts (CLI 入口按 --format 调用 3 个 render)"
size-lines: 445
last-reviewed: "2026-06-03"
---

# result-formatter.spc

## 概览

3 个 render 函数 + 4 个 interface + 1 个 scoreLabel 工具。
**Markdown 渲染**（renderMarkdown）：完整报告，含信任度说明表 + 章节化结果 + 引擎统计 + 共识 URL
**HTML 渲染**（renderHtml）：单文件可分享，深色主题，5 个统计卡 + 3 段结果卡片
**Console 渲染**（renderConsole）：rg/ls 风格精简，**两阶段呈现**（Stage 1 各引擎独立 → Stage 2 合并共识）

## 类型契约

### SearchResult (interface)
**契约**：单条搜索结果（被 ScoredResult / PerEngineResult 复用）。
**字段**：
- `title, url, snippet, source: string`
- `authorityScore: number`（5-10；合并后 = 共识引擎数 × 基础分）
- `confidence: "high" | "medium" | "low"`（共识引擎数 ≥ 3 / = 2 / = 1）
- `citingEngines: string[]`

### Source (interface)
**契约**：单引擎元信息（用于统计行）。
**字段**：
- `engine, count, trustedCount, filteredCount, latencyMs, error?`

### CrossResponse (interface)
**契约**：完整响应——所有 render 函数的入参类型。
**字段**：
- `query, firmed, supported, unique, consensusUrls, warnings: string[]`
- `engineCount, totalEngines, totalRaw, trustedTotal, totalFiltered: number`
- `sources: Source[]`
- `perEngineResults: PerEngineResult[]`（Stage 1 各引擎独立）

### PerEngineResult (interface)
**契约**：单引擎的完整结果（用于 Stage 1）。
**字段**：
- `engine, results: SearchResult[], totalFound, trustedFound, error?`

## 常量

无模块级常量（时间格式化用 `Date.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })`）。

## 函数

### scoreLabel(score: number): { text, tier }
**契约**：权威分 → 人类可读标签。
**5 档**：

| 分 | text | tier |
|---|---|---|
| ≥10 | Tier 1 | 学术/通讯社 |
| ≥9 | Tier 2 | 权威媒体 |
| ≥8 | Tier 3 | 科技/核查 |
| ≥7 | Tier 4 | 权威中文 |
| ≥6 | Tier 5 | 国际组织 |
| <6 | — | — |

**匹配上层**：被 3 个 render 函数共同调用。

### renderMarkdown(data: CrossResponse): string
**契约**：完整 Markdown 报告。
**结构**：
1. 头部：`# 🔍 搜索报告：query` + 时间/数据来源/结果统计
2. 警告段（`data.warnings` 非空时）
3. 信任度分级说明表
4. 3 段结果（firmed / supported / unique）——每条：标题 + 来源表 + snippet 引言
5. 引擎统计表
6. 共识 URL 列表
7. 底部 enterprise-mvp 生成声明
**匹配上层**：被 result-presenter CLI `--format=markdown` 调用。

### renderHtml(data: CrossResponse): string
**契约**：单文件 HTML 报告（深色主题，inline CSS）。
**结构**：
1. `<head>`：inline CSS（`box-sizing`, `flex`, `@media(600px)` 响应式）
2. `.report-header`：查询词 + 时间 + 5 个统计卡（可信/过滤/引擎在线/高置信/中置信）
3. `.warning-box`：警告列表
4. 3 段结果卡片（firmed 红 / supported 黄 / unique 绿）
5. `.table-wrap`：引擎统计表
6. `.footer`
**匹配上层**：被 result-presenter CLI `--format=html` 调用。
**注意**：HTML 中所有 `${...}` 模板注入，未做 XSS 转义（信任 proxy 输出是干净的）。

### renderConsole(data: CrossResponse, opts?: { summaryOnly?: boolean }): string
**契约**：rg/ls 风格精简 CLI 输出。**两阶段呈现**。
**流程**：

**Stage 1**（仅 `!summaryOnly` 时）：
- 显示每引擎独立结果：可信统计 + 每条标题 + tier 标签 + URL
- 关键：LLM 必须先看各引擎分别找到了什么

**Stage 2**（合并共识）：
- 跨引擎共识（firmed+supported）非空时 → 按 section 渲染
- 跨引擎共识为空时 → 兜底：每引擎最优结果（标"未经交叉验证"）
- 末尾：共识 URL 列表

**summaryOnly 模式**（query.ts 调用）：
- 跳过 Stage 1
- Stage 2 的 snippet 截断到 40 字符（完整报告在 Stage 3 由 LLM 整合）

**匹配上层**：被 query.ts `doSearch` 调（summaryOnly=true）；被 result-presenter CLI 调（summaryOnly=undefined）。

## 全局副作用

无（纯函数 + Date 格式化）。

## 匹配上层

- **query.ts**：`doSearch` 调 `renderConsole(data, { summaryOnly: true })` 返回精简摘要给 LLM
- **result-presenter/render.ts**：CLI 入口按 `--format` 调 3 个 render
- **依赖的 CrossResponse 类型**：由 proxy/server.ts 产出，由 query.ts 透传

## 变更日志

- 2026-06-03：删除 renderConsole 死代码 `const W = 90` 和 `let shown = 0`
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- HTML 模板的 CSS 硬编码在字符串中，可抽离为独立文件
- 无 XSS 转义（信任 proxy 输出干净；如未来支持自定义输入需补 escape）
