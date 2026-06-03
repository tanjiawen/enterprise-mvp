---
kind: nd-spc
spec-version: "1.0"
source: query.ts
module: 统一查询工具（两阶段：analyze + search）
purpose: 提供意图分析 + 关键词优化 + 三引擎搜索能力（query 工具）
status: stable
depends-on:
  - "node:fs (readFileSync)"
  - "node:path (dirname)"
  - "node:url (fileURLToPath)"
  - "@earendil-works/pi-coding-agent (ExtensionAPI / ExtensionContext)"
  - "./utils/html-parser.ts (parsePage)"
  - "./utils/result-formatter.ts (CrossResponse, renderConsole)"
depended-by:
  - "pi-cli.ts (通过 --extension 加载)"
  - "PI 工具调用链 (LLM 通过 query 工具搜索)"
size-lines: 650
last-reviewed: "2026-06-03"
---

# query.spc

## 概览

query 扩展是 LLM 的"搜索能力"——两阶段：先 analyze（意图分类 + 关键词优化）→ 再 search（三引擎实际搜索）。
URL 输入直接走 fetch 模式（不经分析）。
**硬性上限 3 轮搜索**（`SEARCHES_PER_BATCH=3`），第 4 轮直接返回"请整理报告"提示，避免 LLM 无限循环。
**FIX-B1 / FIX-B2 关键修复**：
- FIX-B1：proxy 在线检测用 TCP 端口探测（`nc -z 127.0.0.1 3047`），不发 HTTP 请求，不触发 search counter
- FIX-B2：analyze 模式重置 counter，每次话题切换后新一轮搜索从第 1 轮开始
- FIX-RPC-1：session_start handler 用 `void (async () => {...})()` fire-and-forget，handler 本身保持 sync（避免 PI 启动 hang）

## 类型契约

### QueryAngle (interface)
**契约**：单条优化后的搜索角度。
**字段**：
- `angle: string`（角度名，如"官方来源约束"）
- `query: string`（优化后关键词）
- `engines: string[]`（建议使用的引擎）
- `reason: string`（为什么这样选）

### QueryAnalysis (interface)
**契约**：analyze 模式的完整输出。
**字段**：
- `original: string`
- `intent: "news" | "technical" | "factual" | "academic" | "mixed"`
- `intentLabel: string`
- `angles: QueryAngle[]`
- `strategy: string`

### ProxyCrossResponse (interface)
**契约**：proxy `/search/cross` 的原始 JSON 结构（宽松——所有字段 optional）。
**匹配**：由 `normalizeProxyResponse` 转为 `CrossResponse`。

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `PROXY_URL` | `http://127.0.0.1:3047` | proxy 地址 |
| `SEARCHES_PER_BATCH` | `3` | 硬性批次上限（FIX-B2 配合） |
| `SEARCH_TIMEOUT_MS` | `20_000` | 单次 search 超时 |
| `FETCH_TIMEOUT_MS` | `10_000` | 单次 fetchUrl 超时 |
| `searchCountThisTopic` | `number` | 模块级计数器，analyze 模式重置 |
| `DEFAULT_HEADERS` | Chrome 120 UA | 伪装浏览器 |
| `URL_RE` | `/^https?:\/\//i` | URL 检测正则 |

## 函数

### classifyIntent(query: string): { intent, label }
**契约**：根据关键词正则匹配返回意图分类。
**5 类**：
- `news`（新闻查询）— "今日|昨天|本周|新闻|报道"等
- `academic`（学术研究）— "研究|论文|学术|数据"等
- `technical`（技术文档）— "怎么|教程|API|github|代码"等
- `factual`（事实核查）— "是什么|谁|多少|为什么"等
- `mixed`（综合）— 兜底

### translateToEn(query: string): string
**契约**：中英词典替换（10 个常用词：江苏/足球/联赛/美国/中国/经济/技术/人工智能/研究/战争）。
**匹配上层**：被 `optimizeKeywords` 调用，为 technical / factual 角度补充英文检索。

### optimizeKeywords(original, intent): QueryAngle[]
**契约**：根据意图生成 1-3 个搜索角度。
**通用**：永远有"原始查询" + "直接指定 URL（兜底）"两个角度。
**按意图**：
- news → + "官方来源约束"（限定年份）+ "补充角度"（官方发布）
- technical → + "英文技术文档"（translateToEn 翻译）+ "官方文档"（github）
- factual（多词）→ + "精简关键词" + "扩展描述"
- factual（单词）→ + "加后缀（是什么）" + "英文对照"
- academic → + "学术数据库"（arxiv/pubmed site:）+ "中文学术"
- mixed → + "精简关键词" + "扩展角度"

### renderAnalysis(analysis): string
**契约**：把 QueryAnalysis 渲染为 markdown 报告（中文）。
**结构**：
```
**查询分析报告**
原始输入：xxx
查询类型：xxx
**搜索策略建议**
  1. 【角度名】
      关键词：xxx
      引擎：tavily / exa
      说明：xxx
**整体策略**：xxx
```
**匹配上层**：被 analyze 模式返回。

### analyzeQuery(input: string): QueryAnalysis
**契约**：analyze 模式主入口。classifyIntent + optimizeKeywords + 拼 strategy 文本。

### normalizeProxyResponse(raw: ProxyCrossResponse): CrossResponse
**契约**：proxy 原始 JSON → result-formatter 的 `CrossResponse` 严格类型。
**逻辑**：所有字段 defensive 默认值（`?? 0` / `?? ""` / `?? "low"`）。
**匹配上层**：被 `doSearch` 调用。

### doSearch(query: string): Promise<string>
**契约**：POST `/search/cross` + 渲染为 console summary。
**副作用**：HTTP POST
**超时**：20s（独立 AbortController）
**匹配上层**：被 search 模式 execute 调用。
**错误处理**：
- AbortError → `Error("搜索超时（20s），请确认 proxy 已启动：...")`
- 网络错误 → `Error("搜索请求失败：...")`
- HTTP 非 2xx → `Error("搜索服务错误：HTTP ...")`
- JSON 解析失败 → `Error("搜索服务返回了无效的 JSON")`
**返回**：`renderConsole(data, { summaryOnly: true })` ——精简模式，仅引擎统计+每引擎最优标题

### fetchUrl(input: string): Promise<string>
**契约**：抓取 URL 并渲染为 markdown 摘要。
**超时**：10s
**流程**：
1. HTTP GET
2. `parsePage(html)` 解析（from html-parser）
3. 渲染：`title (description) (SPA 警告) 📎 url excerpt(≤600字)`
**匹配上层**：被 URL 输入分支调用。

### readVersion(): string
**契约**：读项目 VERSION 文件。
**优先级**：`process.env.ENTERPRISE_MVP_VERSION` > `../VERSION` 文件 > "unknown"
**匹配上层**：被 setupSession 启动横幅用。

### projectRoot(): string
**契约**：解析项目根目录（extensions/..）。

### setupSession(pi: ExtensionAPI): void
**契约**：注册 `session_start` 事件 handler。
**FIX-RPC-1 关键**：
- handler 本身**保持 sync**（不 await），内部 body 用 `void (async () => {...})()` fire-and-forget
- 避免 PI RPC 模式 hang

**Handler 内部 async 流程**：
1. `searchCountThisTopic = 0`（重置计数）
2. 读 VERSION + 打印启动横幅
3. **FIX-B1**：TCP 端口探测 `nc -z 127.0.0.1 3047`（< 200ms，< 2s timeout）
4. 在线 → return
5. 离线 → `screen -dmS enterprise-mvp-proxy bash -c 'exec node --import tsx/esm server.ts >> /tmp/enterprise-mvp-proxy.log 2>&1'`（< 8s timeout）

### default export (pi: ExtensionAPI): void
**契约**：PI 扩展入口。
**流程**：
1. `setupSession(pi)` 注册 session_start
2. `pi.registerTool({ name: "query", ... })`
3. `pi.on("session_start", () => { setActiveTools(["query", "fetch"]) })`

#### 工具配置

- **name**: `query`
- **label**: `查询`
- **parameters**: `{ input: string, mode?: "auto"|"analyze"|"search", query?: string }`
- **promptGuidelines**（5 条）：
  - keyword search → analyze → search 两阶段
  - URL → fetch 模式
  - 3 轮搜索中只输出精简摘要
  - 3 轮后输出综合报告（标注来源 + 日期）
  - Never dump raw HTML

#### execute 流程

1. 拿 `input, mode, query`
2. **URL 优先**：`URL_RE.test(input)` → 调 `fetchUrl(input)` → 返回 url_fetch detail
3. **analyze 模式**（mode=analyze || (mode=auto && !explicitQuery)）：
   - **FIX-B2**：`searchCountThisTopic = 0`
   - `analyzeQuery(input)` → 渲染 → 返回
4. **search 模式**：
   - 拿 `searchQuery`（explicitQuery || input）
   - `searchCountThisTopic++`
   - `> SEARCHES_PER_BATCH` → 返回 "✅ 3轮搜索已完成。请整理报告" + `search_blocked` detail
   - 否则 `doSearch(searchQuery)` → 返回

## 全局副作用

- 模块级 `searchCountThisTopic` 计数器
- `pi.exec()` 调用：`nc -z` / `screen -dmS`（subprocess 启 proxy）

## 匹配上层

- **PI 启动**：`--extension ${root}/.pi/extensions/query.ts`
- **下游**：
  - `proxy/server.ts` 的 `/search/cross` 端点
  - `html-parser.ts` 的 `parsePage` 函数（注：html-parser.ts 中 export 名为 `parseArticle`，`parsePage` 是否别名或同模块另一处 export，待确认）
  - `result-formatter.ts` 的 `renderConsole`（summaryOnly=true 精简模式）
- **环境变量要求**：
  - `MINIMAX_CN_API_KEY`（transitively via providers）
  - `ENTERPRISE_MVP_VERSION`（可选）
- **FIX 关联**：
  - FIX-RPC-1：handler sync + void async body
  - FIX-B1：TCP 探测（< 200ms，不触发 counter）
  - FIX-B2：analyze 重置 counter
- **能力边界**：
  - 3 轮硬性上限（4 轮起被拦截）
  - 20s search 超时 / 10s fetchUrl 超时

## 变更日志

- 2026-06-03：FIX-RPC-1 修复 RPC hang
- 2026-06-03：FIX-B1 修复 health check 误触发 counter
- 2026-06-03：FIX-B2 修复话题切换不重置 counter
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- `parsePage` 在 html-parser.ts 中是否 export 待核实（query.ts line 445 引用 `parsePage`）
- 启动横幅 ASCII 字符兼容性：Windows cmd 下可能错位
