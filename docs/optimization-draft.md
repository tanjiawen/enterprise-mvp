# enterprise-mvp 搜索代理优化草稿

> 当前版本：v1.0（三引擎串行、单一超时、无缓存）
> 目标版本：v2.0（并行、降级、缓存、质量评分）

---

## 一、现状问题分析

```
用户请求 → crossSearch()
              ├─ searchTavily()   [串行, 等待中...]
              ├─ searchExa()      [串行, 等待中...]
              └─ searchAnysearch() [串行, 等待中...]

问题：
  1. 串行执行：Exa 最慢 10s，Tavily 等 10s 才能开始
  2. 单一超时：Exa 超时 → 整个 cross 返回 500
  3. 无缓存：同一 query 每次都真实请求，消耗 API 配额
  4. 无质量评分：consensus 只看 URL 相同，不看来源权威性
  5. 无健康检查：key 失效只能等实际调用才发现
```

---

## 二、优化方案清单

### 方案 A — 并行调用 + 容错降级（最高优先）

**问题**：串行 + 单一超时，任一引擎失败导致全局失败。

**方案**：

```typescript
// 核心改造：Promise.allSettled，并行 + 部分失败不崩溃
const results = await Promise.allSettled([
  searchTavily(query, num),
  searchExa(query, num),
  searchAnysearch(query, num),
]);

const succeeded = results
  .filter(r => r.status === "fulfilled")
  .map(r => r.value as { engine: string; results: SearchResult[]; count: number });

const warnings = results
  .filter(r => r.status === "rejected")
  .map(r => ({ engine: r.reason }));

// 即使 2/3 引擎失败，也返回成功结果
```

**差异化超时**：

| 引擎 | 超时 | 理由 |
|------|------|------|
| AnySearch 匿名 | 5s | 无需认证，速度快 |
| Tavily | 10s | 带认证，深度搜索 |
| Exa | 15s | 内容最重，时间最长 |

**预期效果**：
- 响应时间：Max(各引擎) → Min(最快成功)
- 容错：3 引擎中 2 个失败，仍返回 1 个引擎结果

---

### 方案 B — 结果缓存

**问题**：相同 query 重复请求浪费 API 配额。

**方案**：

```typescript
// 内存缓存，TTL 5 分钟
const cache = new Map<string, { data: any; expire: number }>();

async function cachedSearch(engine: string, query: string, num: number) {
  const key = `${engine}:${query}:${num}`;
  const hit = cache.get(key);
  if (hit && hit.expire > Date.now()) return hit.data;

  const data = await originalSearch(engine, query, num);
  cache.set(key, { data, expire: Date.now() + 5 * 60 * 1000 });
  return data;
}
```

**缓存策略**：

| 条件 | TTL |
|------|------|
| 新闻类 query | 2 分钟 |
| 常规查询 | 5 分钟 |
| 手动刷新 | 支持 `?refresh=true` |

---

### 方案 C — 质量评分

**问题**：consensus 仅靠 URL 相同，不区分 WSJ 和小博客。

**方案**：

```typescript
// 权威域名白名单，分数权重
const AUTHORITY_SCORE: Record<string, number> = {
  "reuters.com": 10,
  "wsj.com": 10,
  "bbc.com": 9,
  "theverge.com": 8,
  "techcrunch.com": 8,
  "36kr.com": 7,
  "cna.com.tw": 7,
  "_default": 5,
};

function scoreResult(r: SearchResult): number {
  const url = r.url;
  for (const [domain, score] of Object.entries(AUTHORITY_SCORE)) {
    if (url.includes(domain)) return score;
  }
  return AUTHORITY_SCORE["_default"];
}

// consensus 改为加权共识：同一 URL 多个权威引擎引用 → 高可信
```

**评分等级**：

| 分数 | 来源 |
|------|------|
| 10 | Reuters / WSJ |
| 8-9 | BBC / The Verge / TechCrunch |
| 7 | 36kr / CNA |
| 5 | 普通来源 |

---

### 方案 D — 健康检查接口

**问题**：key 失效只能等实际调用才发现，用户感知差。

**方案**：

```
GET http://127.0.0.1:3047/health
```

响应：

```json
{
  "tavily": { "status": "ok", "latency_ms": 1200 },
  "exa":     { "status": "ok", "latency_ms": 3200 },
  "anysearch": { "status": "degraded", "key_invalid": true, "fallback": "anonymous" }
}
```

**实现**：启动时用 dummy query 探测各引擎，返回 key 状态。

---

### 方案 E — 请求日志

**问题**：无审计，无法统计 API 使用量。

**方案**：

```typescript
const requestLog: {
  timestamp: string;
  engine: string;
  query: string;
  latency_ms: number;
  result_count: number;
  error?: string;
}[] = [];

GET /stats?engine=tavily&since=2026-06-01
```

---

## 三、实施优先级

| 优先级 | 方案 | 理由 |
|--------|------|------|
| P0 | A 并行 + 容错 | 可靠性立竿见影，防止单点失败 |
| P1 | B 缓存 | 节省 API 配额，见效快 |
| P2 | C 质量评分 | 提升结果可信度 |
| P3 | D 健康检查 | 运维友好 |
| P4 | E 请求日志 | 可选，长期可加 |

---

## 四、v2.0 目标接口

```typescript
// crossSearch 签名不变，向后兼容
// 内部改为并行 + 缓存 + 评分
async function crossSearch(
  query: string,
  num: number,
  options?: {
    parallel?: boolean;      // 默认 true
    cacheTTL?: number;     // 默认 5分钟
    weightedConsensus?: boolean; // 默认 true
  }
): Promise<CrossResult & { warnings: string[] }>
```

---

## 五、与 pi 原型的对照

| 原型（pi proxy.ts） | enterprise-mvp v1 | enterprise-mvp v2（目标） |
|---------------------|-------------------|--------------------------|
| 单引擎搜索 | 三引擎串行 | 三引擎并行（allSettled） |
| 错误即失败 | 无降级 | 部分失败返回 + warnings |
| 无缓存 | 无缓存 | 内存缓存 + TTL |
| URL 去重 | consensus by URL | consensus by URL + 权威评分 |
| 无健康检查 | 无 | GET /health |
| 无日志 | 无 | 内存请求日志 |
