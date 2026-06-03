---
kind: nd-spc
spec-version: "1.0"
source: trusted-domains.ts
module: 官方可信源白名单 + 权威评分
purpose: 提供域名→权威分映射，proxy 用其过滤非官方来源
status: stable
depends-on: []
depended-by:
  - "proxy/server.ts (scoreResults / mergeAndScore 调用 getAuthorityScore + normalizeUrl)"
size-lines: 290
last-reviewed: "2026-06-03"
---

# trusted-domains.spc

## 概览

数据与逻辑混合的"白名单配置模块"。3 张表 + 1 个缓存 + 2 个工具函数。
**白名单**：`TRUSTED_DOMAINS`（Set，作文档参考；当前过滤逻辑走 `AUTHORITY_SCORE`，不强制 Set 包含）。
**评分**：`AUTHORITY_SCORE`（通用）+ `SPORTS_DOMAINS`（体育专项），分数 5-10。
**查询**：`getAuthorityScore(url)` → O(1) 缓存 + 域名子串匹配。
**标准化**：`normalizeUrl(url)` 去 query/fragment + 去移动端子域名前缀（m./mobile./news./tech./finance./sports.） + 去 www.。

## 类型契约

无显式 interface / type 声明（常量即配置，函数即工具）。

## 常量

| 名称 | 类型 | 用途 |
|---|---|---|
| `TRUSTED_DOMAINS` | `Set<string>` | 约 80 个域名（Tier 1-8），当前未直接过滤；保留作将来强制过滤 + 文档参考 |
| `AUTHORITY_SCORE` | `Record<string, number>` | 通用权威分（5-10），约 100 个域名 |
| `SPORTS_DOMAINS` | `Record<string, number>` | 体育专项权威分（5-7），约 25 个域名（解决"苏超"等国内联赛被全过滤问题） |
| `scoreCache` | `Map<string, number>` | 内部缓存：normalized URL → score |

### Tier 分级（10 分制）

| Tier | 分 | 含义 |
|---|---|---|
| 1 | 10 | 顶级学术 / 顶级通讯社（scholar.google / reuters / nature） |
| 2 | 9 | 权威英文媒体（bbc / bloomberg / economist） |
| 3 | 8 | 科技媒体 / 事实核查（theverge / snopes / politifact） |
| 4 | 7 | 权威中文媒体 / 行业机构（thepaper / caixin / github / ieee） |
| 5 | 6 | 国际组织 / 商业科技新闻（who.int / forbes / prnewswire） |
| - | 5 | 商业门户（163 / sina / sohu / qq.com，非严肃新闻源） |
| - | 0 | 非白名单（`getAuthorityScore` 返回 0 → 过滤） |

## 函数

### normalizeUrl(url: string): string
**契约**：URL 标准化——去 query/fragment + 去移动端子域名前缀 + 去 www.。
**入参**：原始 URL
**出参**：标准化 URL
**副作用**：无（纯字符串变换 + URL 解析）
**匹配上层**：被 `getAuthorityScore` 调用，同时可被 proxy 其他模块复用。
**错误处理**：
- `new URL()` 失败 → 走 fallback `url.split("?")[0].split("#")[0]`

#### 移动端 → 桌面端映射示例

| 原始 | 标准化 |
|---|---|
| `m.36kr.com/...` | `36kr.com/...` |
| `m.sports.sina.com.cn/...` | `sports.sina.com.cn/...` |
| `www.nytimes.com/...` | `nytimes.com/...` |

**目的**：多引擎找到同一文章的不同子域名版本时，标准化后可形成跨引擎共识（firm / supported）。

### getAuthorityScore(url: string): number
**契约**：URL → 权威分（5-10）；非白名单返回 0。
**流程**：
1. `normalizeUrl(url)` → 标准化
2. 查 `scoreCache` → 命中直接返回
3. 取 hostname → 在 `AUTHORITY_SCORE` 子串匹配（`hostname.includes(domain)`）→ 命中记 cache 返回
4. 未命中 → 在 `SPORTS_DOMAINS` 子串匹配 → 命中记 cache 返回
5. 仍未命中 → cache 0 → 返回 0
**副作用**：写 `scoreCache`（Map）
**匹配上层**：被 `proxy/server.ts` 的 `scoreResults` 调用，是过滤逻辑的"判决书"。
**错误处理**：
- `new URL()` 失败 → catch → cache 0 → 返回 0
**注意点**：`hostname.includes(domain)` 是子串匹配，可能误中（如 `"scam.com" includes "cam.com"`），但实践中风险可接受。

## 全局副作用

- `scoreCache` 模块级 Map（进程生命周期内持续累积，需注意内存）

无 process.on() 事件监听。

## 匹配上层

- **proxy/server.ts**：
  - `scoreResults(results, engine)` → 用 `getAuthorityScore` 给每条结果打分；score=0 → 过滤
  - `mergeAndScore(sources)` → 用 `getAuthorityScore` 算 baseScore；用 `normalizeUrl` 做 urlMap 键
  - `crossSearch` → 内部走 `scoreResults` + `mergeAndScore`
- **分数语义**：
  - `score=0` → 过滤（丢弃）
  - `score=5-10` → 保留（进入结果集）
  - 共识倍数：`authorityScore = count * baseScore`（3 引擎 × 10 分 = 30 分）

## 变更日志

- 2026-06-03：新增 `SPORTS_DOMAINS`（解决"苏超"等国内联赛被全过滤）
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- `TRUSTED_DOMAINS` Set 当前未被使用（过滤走分数），可考虑删除或改造
- `scoreCache` 无清理逻辑，长时间运行可能内存膨胀（需 LRU 改造）
