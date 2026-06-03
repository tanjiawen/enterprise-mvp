# Exa API Reference

官方文档：https://exa.ai/docs/reference/search

## Endpoint

```
POST https://api.exa.ai/search
Content-Type: application/json
x-api-key: <your-key>
```

> 也支持 `Authorization: Bearer <your-key>`

## Request Body

```json
{
  "query": "string",
  "type": "auto",
  "max_results": 5,
  "contents": {
    "text": true,
    "highlights": true
  },
  "includeDomains": [],
  "excludeDomains": [],
  "startPublishedDate": "2024-01-01T00:00:00.000Z",
  "endPublishedDate": null
}
```

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `query` | string | — | 搜索词（必填） |
| `type` | string | `"auto"` | `"auto"` 智能混合 / `"instant"` <200ms / `"fast"` 最快 / `"deep"` 深度 |
| `max_results` | integer | — | 结果数 |
| `contents.text` | boolean | — | 请求完整文本（**免费版无此字段**） |
| `contents.highlights` | boolean | — | 请求带引用的文字片段 |
| `includeDomains` | string[] | — | 域名白名单 |
| `excludeDomains` | string[] | — | 域名黑名单 |
| `startPublishedDate` | string | — | ISO 8601，最早发布时间 |
| `endPublishedDate` | string | — | ISO 8601，最晚发布时间 |

## Response

```json
{
  "results": [
    {
      "title": "VoltAgent - Open Source TypeScript AI Agent Framework",
      "url": "https://voltagent.dev/",
      "text": "VoltAgent - Open Source TypeScript AI Agent Framework\n\n## The end-to-end\n\n# AI A...",
      "highlights": ["Composable TypeScript AI agent framework..."]
    }
  ]
}
```

**字段映射优先级**：`results[n].text` → `results[n].highlights[0]` → `📎 ${url}`

> ⚠️ 免费版默认不返回 `text`。若为空，自动降级为 URL 展示。

## 获取 API Key

注册地址：https://exa.ai
