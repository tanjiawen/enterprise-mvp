---
kind: nd-spc
spec-version: "1.0"
source: server.ts
module: enterprise-mvp search proxy
purpose: 三引擎（Tavily / Exa / AnySearch）并行 + 质量评分 + 跨引擎共识的本地搜索代理
status: stable
depends-on:
  - "node:fs (appendFileSync/existsSync/mkdirSync/readFileSync/unlinkSync/writeFileSync)"
  - "node:http (createServer)"
  - "node:net (createServer — 端口探测)"
  - "../.pi/extensions/utils/snippet-cleaner.ts (cleanSnippet)"
  - "./trusted-domains.ts (getAuthorityScore, normalizeUrl)"
depended-by:
  - ".pi/extensions/query.ts (POST /search/cross)"
  - ".pi/extensions/query.ts session_start (proxy 进程启停)"
  - "feishu-bot (经 pi 子进程间接触发)"
size-lines: 1030
last-reviewed: "2026-06-03"
---

# server.spc

## 概览

HTTP server on `127.0.0.1:3047`。API key 永不出本机。
**3 引擎并行**（`Promise.allSettled`）：Tavily (12s) / Exa (15s) / AnySearch (8s)。
**质量评分**：非白名单域名直接过滤；共识引擎数 × 基础权威分 = 最终 score。
**两阶段呈现的原始数据**：`perEngineResults` 保留各引擎独立结果，供 LLM 评估。
**健壮性**：端口探测、unhandledRejection 不退出、PID 文件、信号优雅关闭。

## 类型契约

### SearchResult (interface)
**契约**：单条原始结果。
**字段**：`title, url, snippet, source: string`

### ScoredResult (interface)
**契约**：带评分的 SearchResult。
**字段**：SearchResult + `authorityScore, confidence, citingEngines`

### EngineResult (interface)
**契约**：单引擎完整结果。
**字段**：`engine, results, count, filteredCount, trustedCount, latencyMs, error?, scoredResults?`

### CrossResult (interface)
**契约**：跨引擎聚合完整响应（CrossResponse 在 result-formatter 中同名）。
**字段**：`query, sources, firmed, supported, unique, consensusUrls, perEngineResults, warnings, engineCount, totalEngines, totalFiltered, trustedTotal, totalRaw`

### HealthStatus (interface)
**契约**：健康检查状态。
**字段**：`status: "ok"|"degraded"|"failed", latencyMs?, keyValid?, fallback?, error?`

### RequestLogEntry (interface)
**契约**：请求日志条目。
**字段**：`timestamp, engine, query, latencyMs, resultCount, status: "ok"|"error", error?`

### CacheEntry (interface)
**契约**：搜索缓存条目。
**字段**：`data: SearchResult[], expire: number`（epoch ms）

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `PORT` | `3047` | 监听端口 |
| `LOG_DIR` | `/tmp/enterprise-mvp-logs` | 持久化日志目录 |
| `LOG_FILE` | `${LOG_DIR}/requests.jsonl` | 请求日志（JSONL 追加） |
| `CACHE_STATS_FILE` | `${LOG_DIR}/cache-stats.json` | 缓存快照 |
| `TIMEOUT` | `{ tavily: 12_000, exa: 15_000, anysearch: 8_000 }` | 差异化超时 |
| `CACHE_TTL_MS` | `5 * 60 * 1_000` | 5 分钟缓存 |
| `MAX_LOG_SIZE` | `1000` | 内存日志上限 |
| `HEALTH_TTL_MS` | `60_000` | 1 分钟健康检查缓存 |
| `TOTAL_ENGINES` | `3` | 总引擎数 |
| `PID_FILE` | `/tmp/enterprise-mvp-proxy.pid` | 进程 ID 文件 |
| `config` | `{ tavily, exa, anysearch }` | 3 引擎的 key + endpoint |

## 函数

### fetchWithTimeout(url, options): Promise<Response>
**契约**：fetch + AbortController + timeout 的包装。
**入参**：`options.timeoutMs` 默认 15s
**匹配上层**：被 3 个 search* + 3 个 checkEngineHealth* 调用。

### cacheKey(engine, query, num): string
**契约**：`${engine}:${query}:${num}` 格式。
**匹配上层**：被 getCached / setCached 调用。

### getCached(engine, query, num): SearchResult[] | null
**契约**：查缓存；过期则删并返回 null。
**匹配上层**：被 3 个 search* 调用。

### setCached(engine, query, num, data): void
**契约**：写缓存，5 分钟 TTL。
**匹配上层**：被 3 个 search* 调用。

### writePersistentLog(entry): void
**契约**：JSONL 追加写 `/tmp/.../requests.jsonl`。
**副作用**：fs.appendFileSync
**错误处理**：所有 fs 错误静默吞掉（不影响主流程）。

### writeCacheStats(): void
**契约**：写缓存快照 `{ timestamp, size, keys[] }`。
**副作用**：fs.writeFileSync

### logRequest(entry): void
**契约**：内存 ring buffer（MAX_LOG_SIZE=1000）+ 持久化追加。

### searchTavily(query, num): Promise<SearchResult[]>
**契约**：调 Tavily API。
**超时**：12s
**入参**：`{ api_key, query, max_results, search_depth: "advanced", language: "auto", include_answer, include_raw_content: false, include_images: false, chunks_per_source: 3, include/exclude_domains: [] }`
**特别**：移除 `topic: "news"`（体育内容不在 news 分类会降权）
**snippet 处理**：`cleanSnippet(r.content)`（Tavily content 脏，需要清洗）
**匹配上层**：被 crossSearch 调用。
**缓存**：走 searchCache。
**错误处理**：HTTP 非 ok → `Error("Tavily ${status}")`；no key → `[]`

### searchExa(query, num): Promise<SearchResult[]>
**契约**：调 Exa API。
**超时**：15s
**入参**：`{ query, type: "auto", startPublishedDate: <7 天前>, useAutoprompt: true, max_results, contents: { text, highlights } }`
**snippet 处理**：直接用 `r.text?.trim() || r.highlights?.[0]?.trim() || "📎 ${url}"`（Exa 较干净）
**匹配上层**：被 crossSearch 调用。
**缓存**：走 searchCache。
**错误处理**：HTTP 非 ok → `Error("Exa ${status}")`；no key → `[]`

### searchAnysearch(query, num): Promise<SearchResult[]>
**契约**：调 AnySearch API，含**匿名降级**机制。
**超时**：8s
**降级**：带 key → 401/403 → 静默降级匿名（不抛错）
**API 已下线**：404/503 → 静默返回 `[]`，不抛异常
**snippet 处理**：`r.content?.trim() || r.description?.trim() || "📎 ${url}"`（AnySearch content 干净，不调 cleanSnippet）
**匹配上层**：被 crossSearch 调用。
**缓存**：走 searchCache。

### scoreResults(results, engine): { scored, filtered }
**契约**：给结果附加权威分 + 置信度初值（`"low"` + `citingEngines: [engine]`）。
**过滤**：`score === 0` → 过滤 + `filtered++`
**匹配上层**：被 crossSearch（per-engine）+ mergeAndScore（合并前再调）调用。

### mergeAndScore(sources): { firmed, supported, unique, consensusUrls }
**契约**：跨引擎聚合。
**核心算法**：
1. 每个 source 调 scoreResults → 拿 scored
2. 按 `normalizeUrl(r.url)` 聚合到 urlMap（Set<engine> 记录引用引擎）
3. 按引用引擎数降序排
4. 每组取"权威分最高的结果"作代表
5. 共识分 = `count * baseScore`（3 引擎 × 10 分 = 30 分）
6. 分桶：
   - `count >= 3` → firmed (confidence: high)
   - `count === 2` → supported (confidence: medium)
   - `count === 1` → unique (confidence: low)
7. 共识 URL 列表 = count >= 2 的标准化 URL
**匹配上层**：被 crossSearch 调用。

### crossSearch(query, num): Promise<CrossResult>
**契约**：方案 A 核心——`Promise.allSettled` 并行 3 引擎 + 合并。
**流程**：
1. `Promise.allSettled([searchTavily, searchExa, searchAnysearch])`
2. 遍历 settled：fulfilled → sources + log ok；rejected → sources + warnings + log error
3. `mergeAndScore(sources)` → 共识结果
4. 统计：rawTotal = sum(count)；trustedTotal = firmed+supported+unique；totalFiltered = rawTotal - trustedTotal
5. 全部过滤追加警告
6. 构造 perEngineResults（Stage 1 展示用）
**匹配上层**：被 HTTP `/search/cross` 调用。

### checkEngineHealth(engine): Promise<HealthStatus>
**契约**：单引擎健康检查。
**60s 缓存**。
**行为**：
- tavily / exa：检查 `config.xxx.key` + 发 test query + 5s 超时
- anysearch：探测 key（401/403 → degraded/keyValid=false/fallback=anonymous）
- 全失败：status="failed"
**匹配上层**：被 HTTP `/health` 端点调用。

### writePidFile() / removePidFile()
**契约**：进程 ID 文件管理。
**副作用**：fs.writeFileSync / fs.existsSync + unlinkSync
**错误处理**：所有 fs 错误静默吞掉。

### gracefulShutdown(signal: string): void
**契约**：SIGTERM/SIGINT/SIGHUP 优雅关闭。
**流程**：打印 → 删 PID → closeAllConnections → exit(0)
**匹配上层**：被 3 个 process.on(signal) 调用。

### checkPortFree(): Promise<void>
**契约**：启动前主动探测端口。
**逻辑**：net.createServer().listen → 成功 → close + resolve；失败 EADDRINUSE → 打印 kill 提示 + exit(1)
**匹配上层**：被 main() 调用。

### main(): Promise<void>
**契约**：proxy 启动入口。
**流程**：
1. `checkPortFree()` ——端口探测（提前退出）
2. `writePidFile()`
3. `server.listen(3047, "127.0.0.1")` + error / listening 监听
4. 启动横幅输出（端口、引擎、endpoints、PID）
**匹配上层**：被文件末尾 `main()` 调用。

### HTTP server handler (匿名)
**契约**：路由分发。
**端点**：

| 方法 | 路径 | 用途 |
|---|---|---|
| OPTIONS | * | CORS 预检（204） |
| GET | `/health` | 三引擎健康检查（并行） |
| GET | `/stats?engine=&since=` | 请求统计（按引擎/时间过滤） |
| GET | `/cache/stats` | 缓存快照 |
| POST | `/cache/clear` | 清空缓存 |
| GET | `/logs?engine=&since=&limit=` | 请求日志 |
| POST | `/search/tavily` | 单引擎 Tavily |
| POST | `/search/exa` | 单引擎 Exa |
| POST | `/search/anysearch` | 单引擎 AnySearch |
| POST | `/search/cross` | 跨引擎聚合（query.ts 用） |

**错误处理**：JSON parse fail / missing query → 400；500 catch；404 unknown path

## 全局副作用

- `searchCache: Map` —— 5 分钟内存缓存
- `requestLog: Array` —— 1000 条内存 ring buffer
- `healthCache: Map` —— 60 秒健康检查缓存
- `process.on("uncaughtException")` —— 致命 → 删 PID → exit(1)
- `process.on("unhandledRejection")` —— 记录但不退出
- `process.on("SIGTERM"/"SIGINT"/"SIGHUP")` —— 优雅关闭
- 写 `/tmp/enterprise-mvp-logs/requests.jsonl`（持久化日志）

## 启动入口

`main()`（文件末尾调用）：
1. `checkPortFree()`
2. `writePidFile()`
3. `server.listen(3047, "127.0.0.1")`
4. error handler 处理 EADDRINUSE / EACCES 等
5. listening handler 打印启动横幅

## 匹配上层

- **query.ts**：POST `/search/cross`（mode=search）+ session_start 启 proxy
- **feishu-bot**：经 pi 子进程间接触发（每条飞书消息 → query 工具 → proxy）
- **环境变量要求**：
  - `TAVILY_API_KEY`（可选，无 key → 跳过 Tavily）
  - `EXA_API_KEY`（可选）
  - `ANYSEARCH_API_KEY`（可选，无 key 走匿名）
- **端口冲突保护**：
  - 启动前 `checkPortFree()` 主动探测
  - listen 失败 EADDRINUSE 打印 kill 提示
- **死代码清理记录**：删除 `const thirtyDaysAgo = new Date()` 残留（searchExa 已切到 7 天）

## 变更日志

- 2026-06-03：删除 `thirtyDaysAgo` 死代码（searchExa 改用 sevenDaysAgo）
- 2026-06-03：AnySearch API 已下线，静默降级（不抛错）
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- 任何 search 重试未做（一次失败直接进 sources.error）
- 健康检查缓存 60s 期间，engine 真挂了也不会被察觉
- requestLog 内存 ring buffer 满了会丢老的（FIFO），无持久化保留
