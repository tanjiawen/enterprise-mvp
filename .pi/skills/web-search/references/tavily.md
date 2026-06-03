# Tavily API Reference

官方文档：https://docs.tavily.com/documentation/api-reference/endpoint/search

## Endpoint

```
POST https://api.tavily.com/search
Content-Type: application/json
```

> API key 放在 **body** 中，不在 header。

## Request Body

```json
{
  "api_key": "tvly-...",
  "query": "string",
  "max_results": 5,
  "search_depth": "basic",
  "include_answer": false,
  "include_raw_content": false,
  "include_images": false,
  "chunks_per_source": 3,
  "include_domains": [],
  "exclude_domains": [],
  "topic": "general"
}
```

| 参数 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `api_key` | string | — | ✅ | 放在 body，不是 header |
| `query` | string | — | ✅ | 搜索词 |
| `max_results` | integer | `5` | ❌ | 范围 0–20 |
| `search_depth` | string | `"basic"` | ❌ | `"basic"` 快 / `"deep"` 深度 |
| `include_answer` | boolean | `false` | ❌ | 返回 LLM 摘要（建议关） |
| `include_raw_content` | boolean | `false` | ❌ | 返回原始 HTML（建议关） |
| `include_images` | boolean | `false` | ❌ | 返回图片数组 |
| `chunks_per_source` | integer | `3` | ❌ | 每条结果取 N 个内容块 |
| `include_domains` | string[] | `[]` | ❌ | 白名单域名 |
| `exclude_domains` | string[] | `[]` | ❌ | 黑名单域名 |
| `topic` | string | `"general"` | ❌ | `"general"` / `"news"` |

## Response

```json
{
  "results": [
    {
      "title": "VoltAgent - Open Source TypeScript AI Agent Framework",
      "url": "https://voltagent.dev",
      "content": "# AI Agent EngineeringPlatform. `import { openai }..."
    }
  ]
}
```

**字段映射**：`results[n].content` → `snippet`

## 获取 API Key

注册地址：https://app.tavily.com
