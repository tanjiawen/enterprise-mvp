# enterprise-mvp v2.0 变更日志

> 完成日期：2026-06-01
> 代码行数：proxy/server.ts 771 行

---

## 变更概览

| 变更 | 说明 |
|------|------|
| 五套优化全部落地 | 并行 + 缓存 + 评分 + 健康检查 + 日志 |
| 接口向后兼容 | `/search/cross` 响应结构扩展，但旧接口仍可用 |
| 新增端点 | `GET /health`、`GET /stats` |

---

## 方案 A — 并行调用 + 容错降级

**改动**：原 `Promise.all` 串行 → `Promise.allSettled` 并行 + 部分失败不崩溃

```typescript
// 核心：Promise.allSettled，任一引擎失败不影响其余
const settled = await Promise.allSettled([
  searchTavily(query, num),
  searchExa(query, num),
  searchAnysearch(query, num),
]);
```

**差异化超时**：

| 引擎 | 超时 |
|------|------|
| AnySearch | 5s |
| Tavily | 12s |
| Exa | 15s |

---

## 方案 B — 结果缓存

**改动**：各引擎函数增加缓存查询/写入，TTL 5 分钟

```typescript
const cached = getCached("tavily", query, num);
if (cached) return cached;
// ... fetch ...
setCached("tavily", query, num, results);
```

---

## 方案 C — 质量评分

**改动**：新增 `ScoredResult` 类型 + `normalizeUrl()` + `mergeAndScore()`

**权威域名权重表**：

| 分数 | 来源 |
|------|------|
| 10 | Reuters / WSJ |
| 9 | BBC / Bloomberg |
| 8 | The Verge / TechCrunch / Ars Technica / Wired |
| 7 | 36kr / CNA |
| 5 | 其他（默认）|

**URL 标准化**：去除跟踪参数（`?rpc=401&chan=...`），确保同一文章跨引擎归并

**置信度分级**：

| 级别 | 条件 | 说明 |
|------|------|------|
| `high` | ≥ 3 引擎共识 | 最强共识，直接引用 |
| `medium` | = 2 引擎共识 | 中等共识，参考引用 |
| `low` | 单引擎 | 需交叉验证，谨慎对待 |

**权威分公式**：`count × baseScore`（共识引擎数 × 域名基础分）

---

## 方案 D — 健康检查

**端点**：`GET http://127.0.0.1:3047/health`

**响应**：

```json
{
  "overall": "ok | degraded | failed",
  "tavily": { "status": "ok", "latencyMs": 1037 },
  "exa":     { "status": "ok", "latencyMs": 1369 },
  "anysearch": { "status": "degraded", "keyValid": false, "fallback": "anonymous" },
  "cacheSize": 0,
  "logSize": 6
}
```

**缓存**：结果缓存 60 秒，避免频繁探测

---

## 方案 E — 请求日志

**端点**：`GET http://127.0.0.1:3047/stats`

**响应**：

```json
{
  "totalRequests": 6,
  "okCount": 6,
  "errorCount": 0,
  "avgLatencyMs": 0,
  "byEngine": {
    "tavily": { "count": 2, "ok": 2, "err": 0, "avgLatencyMs": 0 },
    "exa":    { "count": 2, "ok": 2, "err": 0, "avgLatencyMs": 0 },
    "anysearch": { "count": 2, "ok": 2, "err": 0, "avgLatencyMs": 0 }
  },
  "recent": [...]
}
```

---

## v2 完整响应格式（cross）

```json
{
  "query": "Nvidia RTX Spark",
  "sources": [
    { "engine": "tavily", "results": [...], "count": 5, "latencyMs": 0 },
    { "engine": "exa",    "results": [...], "count": 5, "latencyMs": 0 },
    { "engine": "anysearch", "results": [...], "count": 5, "latencyMs": 0 }
  ],
  "firmed":    [ ... ],   // 3引擎共识，high confidence
  "supported": [ ... ],   // 2引擎共识，medium confidence
  "unique":    [ ... ],   // 单引擎，low confidence
  "consensusUrls": [ "https://www.theverge.com/..." ],
  "warnings":  [],
  "engineCount": 3,
  "totalEngines": 3
}
```

---

## 下一步优化方向

- [ ] `weightedConsensus` 选项：按引擎质量加权（如 Reuters 引用 > 博客引用）
- [ ] 缓存管理接口：`GET /cache/clear`
- [ ] 持久化日志（写入文件，支持轮转）
- [ ] Exa `useAutoprompt` 实际效果验证
