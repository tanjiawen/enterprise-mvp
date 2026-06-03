---
kind: nd-spc
spec-version: "1.0"
source: html-parser.ts
module: HTML 文章解析器
purpose: 从 HTML 页面提取元数据（标题/作者/日期/描述）+ 正文 + SPA 判定
status: stable
depends-on: []  # 纯字符串 + 正则，无外部依赖
depended-by:
  - ".pi/extensions/fetch.ts (parseArticle)"
  - ".pi/extensions/query.ts (parsePage — 注：query 中调用名为 parsePage，但实际未在本文件 export，待确认是否同模块的另一入口)"
size-lines: 364
last-reviewed: "2026-06-03"
---

# html-parser.spc

## 概览

HTML → 结构化文章解析器。3 大功能：
1. **元数据提取**：title / description / author / publishDate
2. **正文提取**：4 策略递降（语义标签 → CMS class → 最大块 → fallback body）
3. **SPA 判定**：检测 React/Next/Vue/Angular 标记 + 主体文字密度

2 个辅助模块：HTML 实体解码 + 噪音段落清洗。
4 段 11 个函数，串行管线。

## 类型契约

### ParseResult (interface)
**契约**：`parseArticle` 的返回值。
**字段**：
- `title: string`
- `description: string`
- `author: string`
- `publishDate: string`
- `content: string`（清洗后）
- `isSPA: boolean`
- `hostname: string`

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `MAX_CONTENT_CHARS` | `4000` | 单篇文章最大字符数（超出截断 + 标注） |
| `MAX_RESPONSE_BYTES` | `10 * 1024 * 1024` | 10 MB（保留，未在 parseArticle 中使用） |

## 函数

### decodeHtmlEntities(text: string): string
**契约**：解码 HTML 实体。
**支持**：`&nbsp; &emsp; &ensp; &amp; &lt; &gt; &quot; &#39; &#151; &#NNN; &#xHH;`
**匹配上层**：被所有 extract* 函数 + cleanArticleContent 调用。
**错误处理**：非法数字实体静默回退为原始字符串。

### extractTitle(html: string): string
**契约**：从 HTML 提取 title。
**优先级**：`og:title`（2 种属性顺序）→ `<title>` → `<h1>`
**匹配上层**：被 `parseArticle` 调用。

### extractDescription(html: string): string
**契约**：从 HTML 提取 description。
**优先级**：`og:description`（2 种属性顺序）→ `<meta name="description">`（2 种属性顺序）
**匹配上层**：被 `parseArticle` 调用。

### extractPublishDate(html: string): string
**契约**：从 HTML 提取发布日期（YYYY-MM-DD）。
**优先级**：
1. JSON-LD `"datePublished": "..."`
2. Open Graph `article:published_time`
3. `<meta name="publishdate|date|article:published_time">`
4. 通用日期正则（`20YY-MM-DD` / `20YY年M月D日`）
**匹配上层**：被 `parseArticle` 调用。
**错误处理**：未匹配返回 `""`（caller 兜底 "（日期未知）"）。

### extractAuthor(html: string): string
**契约**：从 HTML 提取作者。
**匹配**：`<meta name|property="author|article:author">`
**匹配上层**：被 `parseArticle` 调用。

### detectSPA(html: string): boolean
**契约**：判定是否为 JS 渲染页面（SPA）。
**判定逻辑**：
1. 提取纯文本（去 script/style/comment/noscript/标签/空白）
2. `rawText.length < 500` → 视为 SPA
3. 检测框架标记（`data-reactroot` / `__NEXT_DATA__` / `data-v-xxx` / `ng-app`）
4. 检测 body 文字密度（`< 200` 字符）
5. 框架标记命中 **且** body 文字少 → 判定 SPA
**匹配上层**：被 `parseArticle` 调用（`isSPA` 字段）。

### extractBody(html: string): string
**契约**：4 策略递降提取正文 HTML 块。
**流程**：
1. 移除 `script / style / comment / noscript / nav / header / footer / aside`
2. 策略 1 — 语义标签：`<article>` → `<main>` → `role="main"`（要求去标签后文字 > 100 字）
3. 策略 2 — CMS class/id：`article-content` / `post-content` / `entry-content` / `content` / `main-content`（5 个 pattern）
4. 策略 3 — 最大正文块 heuristic：扫所有 `<div>`，取"文字/标签比 > 5 且文字最长"的 div
5. 策略 4 — fallback 到 `<body>`
**匹配上层**：被 `parseArticle` 调用，输出供 `cleanArticleContent` 清洗。
**错误处理**：所有策略失败 → 返回 `body` 内容（兜底）。

### cleanArticleContent(htmlBody: string): string
**契约**：把 HTML 块清洗为干净文本。
**流程**：
1. 块级标签转换行：`<p>` → `\n\n`、`<div>` → `\n`、`<br>` → `\n`
2. 移除剩余 HTML 标签 → 空格
3. `decodeHtmlEntities`
4. 移除站点头部噪音（Markdown 导航、分享块、免责声明、版权）
5. 合并空白（`\n{3,}` → `\n\n`、`[ \t]{2,}` → 空格）
6. 截断到 `MAX_CONTENT_CHARS`（尽量在段落边界）
**匹配上层**：被 `parseArticle` 调用，输出最终 `content` 字段。
**副作用**：无（纯字符串变换）。

### parseArticle(html: string, url: string): ParseResult
**契约**：统一入口。
**流程**：
1. 从 url 提取 hostname（try/catch 兜底 `""`）
2. `cleanArticleContent(extractBody(html))` → rawContent
3. **段落去重后处理**（图集页常见问题：同一开场白随每张图重复 N 次）：
   - 统计每段出现频率
   - 频率 ≥ 3 且长度 > 20 → 保留第一条，后续过滤
   - "新华社记者 XXX 摄" / "摄 XXX" → 直接过滤
   - 纯标点 → 过滤
4. 合并空白返回
5. 构造 ParseResult
**匹配上层**：被 `fetch.ts` 调用。
**错误处理**：URL 解析失败 → hostname=""；其他异常透传。

## 全局副作用

无（纯函数模块）。

## 匹配上层

- **fetch.ts**：调 `parseArticle(html, url)` 解析抓取的文章
- **query.ts**：调 `parsePage(html)`（注：本文件未 export `parsePage`，待 query.ts 实际使用方式确认）

## 变更日志

- 2026-06-03：ND-SPC v1.0 初版

## 待办

- `MAX_RESPONSE_BYTES` 声明但未使用
- `parsePage` 是否应在本文件 export？query.ts 的引用待核实
