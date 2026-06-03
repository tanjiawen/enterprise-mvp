# AnySearch API Reference

官方文档：https://www.anysearch.com/docs

## Endpoint

```
POST https://api.anysearch.com/v1/search
Content-Type: application/json
Authorization: Bearer <your-key>       ← key 在 header（不是 body）
```

> 支持**匿名调用**（per-IP 每日免费额度）。不带 `Authorization` header 即可匿名访问。

## Request Body

```json
{
  "query": "string",
  "max_results": 10,
  "domains": [],
  "content_types": [],
  "zone": "intl",
  "language": "en",
  "providers": [],
  "constraint": {
    "freshness": "month",
    "from": "2024-01-01T00:00:00Z",
    "to": null
  }
}
```

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `query` | string | — | 搜索词（必填） |
| `max_results` | integer | `10` | 范围 1–100 |
| `domains` | string[] | — | 领域过滤（见下表） |
| `content_types` | string[] | — | 内容类型（见下表） |
| `zone` | string | — | `"cn"` / `"intl"` 区域 |
| `language` | string | — | 语言偏好，例如 `zh-CN`、`en` |
| `providers` | string[] | — | 指定使用的 provider |
| `constraint.freshness` | string | — | 时间窗口：`day` / `week` / `month` / `year` |
| `constraint.from` | string | — | RFC3339 起始时间 |
| `constraint.to` | string | — | RFC3339 结束时间 |

### Domains（22个）

```
general, code, tech, fashion, travel, home, ecommerce, gaming,
film, music, finance, academic, legal, business, ip, security,
education, health, religion, geo, environment, energy
```

### Content Types（9个）

```
web, news, code, doc, academic, data, image, video, audio
```

## Response

```json
{
  "results": [
    {
      "title": "Go 1.22 Release Notes",
      "url": "https://go.dev/doc/go1.22",
      "description": "Go 1.22 is a major release...",
      "content": "Detailed content here...",
      "source": "web",
      "score": 0.87,
      "quality_score": 0.95,
      "published_at": "2024-02-06T00:00:00Z"
    }
  ],
  "metadata": {
    "total_results": 1,
    "search_time_ms": 342,
    "routes_queried": 2,
    "routes_succeeded": 2
  }
}
```

**字段映射优先级**：`results[n].description` → `results[n].content` → `📎 ${url}`

## Error Codes

| HTTP | Symbol | 说明 |
|---|---|---|
| 401 | `invalid_api_key` | key 不存在/已禁用/未绑定账户 |
| 403 | `expired_api_key` | key 已过期 |
| 402 | `quota_exhausted` | 配额耗尽 |
| 429 | `rate_limit_exceeded` | 速率限制 |

> ⚠️ 如果带 key 返回 401/403，说明 key 无效，可尝试不带 key 的匿名模式。

## 获取 API Key

注册地址：https://www.anysearch.com
