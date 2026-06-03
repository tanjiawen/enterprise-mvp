---
kind: nd-spc
spec-version: "1.0"
source: fetch.ts
module: 深度文章抓取工具
purpose: 按 URL 抓取完整 HTML 页面，解析为结构化 markdown 供 LLM 整合
status: stable
depends-on:
  - "@earendil-works/pi-coding-agent (ExtensionAPI / ExtensionContext)"
  - "./utils/html-parser.ts (parseArticle)"
depended-by:
  - "pi-cli.ts (通过 --extension 加载)"
  - "PI 工具调用链 (LLM 通过 fetch 工具深读文章)"
size-lines: 187
last-reviewed: "2026-06-03"
---

# fetch.spc

## 概览

注册 `fetch` 工具：拿 URL → HTTP GET → 解析 HTML → 渲染为 markdown。
**与 `query` 配合使用**：query 找到候选 URL → fetch 抓全文 → LLM 整合。
两阶段流水线：query 召回 → fetch 抓取 → LLM 整合（自身只负责中间一步）。
15s 超时；只支持 text/html；非 HTML 抛错。

## 类型契约

### FetchResult (interface)
**契约**：单篇文章抓取的结构化结果。
**字段**：
- `title: string`
- `source: string`（域名）
- `publishDate: string`（YYYY-MM-DD 或 "（日期未知）"）
- `url: string`
- `isSPA: boolean`（是否 JS 渲染页面）
- `content: string`（清洗后的正文）
- `author: string`（或 "（作者未知）"）

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `FETCH_TIMEOUT_MS` | `15_000` | 单次 HTTP 超时（15s） |
| `DEFAULT_HEADERS` | Chrome 120 UA + zh-CN 优先 | 伪装浏览器，避免被反爬 |

## 函数

### fetchArticle(url: string): Promise<FetchResult>
**契约**：抓取单篇文章并解析。
**流程**：
1. 自建 `AbortController` + `setTimeout(15s)` 包装 fetch
2. `parseArticle(html, url)` 解析（来自 html-parser.ts）
3. 构造 `FetchResult`（缺失字段填 "（未知）" 兜底）
**副作用**：HTTP GET + HTML 解析
**匹配上层**：被工具 `execute` 调用。
**错误处理**：
- AbortError → `Error("抓取超时（15s）：${url}")`
- 网络错误 → `Error("网络请求失败：...")`
- HTTP 非 2xx → `Error("HTTP ${status} ...")`
- 非 HTML → `Error("非 HTML 页面...")`
**PI 强约束**：内部用 `AbortController` + `setTimeout` 而非 caller 的 signal（fetch 工具未在 execute 参数接 caller signal）

### renderArticleAsMarkdown(article: FetchResult): string
**契约**：把 FetchResult 渲染为 LLM 友好的 markdown。
**结构**：
```
## {title}
**来源**：xxx  **发布日期**：xxx  **作者**：xxx
**链接**：xxx
_⚠️ JS 渲染页面，内容可能不完整_  (仅 isSPA=true)
---
{content}
---
*来源：xxx | xxx | xxx*
```
**匹配上层**：被工具 `execute` 调用。
**注意**：`author === "（作者未知）"` 时不显示作者行。

### default export (pi: ExtensionAPI): void
**契约**：PI 扩展入口，注册 `fetch` 工具 + `session_start` 自动激活。
**副作用**：
- `pi.registerTool({ name: "fetch", ... })`
- `pi.on("session_start", () => { setActiveTools(["fetch"]) })`
**匹配上层**：被 PI 启动时加载。

#### 工具配置

- **name**: `fetch`
- **label**: `抓取`
- **parameters**: `{ url: string (必填), ref?: string }`
- **promptGuidelines**:
  - Search results → read Stage 1 → identify URLs
  - Then use fetch to get full article
  - 一次只抓一篇
  - 先 query → 再 fetch → 最后整合
  - Never dump raw HTML

#### execute 流程

1. 拿 `url, ref` 参数
2. `fetchArticle(url.trim())` → article
3. `renderArticleAsMarkdown(article)` → markdown
4. 构造 `header = "**抓取完成**" + (ref ? "（来源：xxx）" : "") + " — title\n"`
5. 返回 `content: [{ type: "text", text: header + markdown }]`
6. `details`: `{ type: "article_fetch", url, title, publishDate, source }`

## 全局副作用

无（仅注册工具 + 激活）。

## 匹配上层

- **PI 启动**：`--extension ${root}/.pi/extensions/fetch.ts`
- **上游**：`query` 工具召回 URL 后，LLM 调 fetch 抓全文
- **下游 HTML 解析**：`html-parser.ts.parseArticle`（标题/正文/作者/日期/SPA 判定）
- **HTTP 超时**：15s（不接 caller signal，独立 AbortController）
- **能力边界**：仅支持 HTML；SPA 页面内容可能不完整（标注 isSPA=true）

## 变更日志

- 2026-06-03：ND-SPC v1.0 初版

## 待办

- 未接 caller AbortSignal，PI session 中断时无法取消 in-flight HTTP 请求
