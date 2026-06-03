---
kind: nd-spc
spec-version: "1.0"
source: read-image.ts
module: 多模态图片读取工具
purpose: 让 LLM 读取并理解本地图片（依赖 M3 视觉能力）
status: stable
depends-on:
  - "node:fs/promises (readFile)"
  - "@earendil-works/pi-coding-agent (ExtensionAPI / ExtensionContext)"
depended-by:
  - "pi-cli.ts (通过 --extension 加载)"
  - "PI 工具调用链 (LLM 通过 mvp_image_read 工具读图)"
size-lines: 104
last-reviewed: "2026-06-03"
---

# read-image.spc

## 概览

注册 `mvp_image_read` 工具：接收本地图片绝对路径，读取为 base64，返回扁平 ImageContent。
PI 内部把 `mimeType/data` 扁平结构转成 API 的 `source.media_type` 格式。
与 `providers.ts` 配合：M3 模型 `input: ["text", "image"]` 接收多模态输入。

## 类型契约

无显式 interface 声明；execute() 返回值隐式结构：

```ts
{
  content: [{ type: "image", mimeType: string, data: string }],
  details: { type: "image_read", mimeType: string, sizeKb: number }
}
```

## 常量

| 名称 | 值 | 用途 |
|---|---|---|
| `MEDIA_TYPE_MAP` | `Record<string, string>` | 扩展名 → MIME 映射（jpg/png/gif/webp/svg/bmp） |

## 函数

### inferMediaType(pathOrUrl: string): string
**契约**：从路径或 URL 推断 MIME 类型。先按后缀名查表，再尝试从 URL 提取扩展名，兜底返回 `image/jpeg`。
**匹配上层**：被 `readLocalImage` 调用。
**错误处理**：不抛错，兜底 MIME。

### readLocalImage(filePath: string): Promise<{ mimeType: string; data: string }>
**契约**：读取本地文件 → base64 编码 + MIME 推断。
**副作用**：`readFile` 读取磁盘。
**匹配上层**：被工具 `execute` 调用。
**错误处理**：文件不存在 / 无权限 → 抛出原生 fs 错误，透传给 LLM。

### default export (pi: ExtensionAPI): void
**契约**：PI 扩展入口，注册 `mvp_image_read` 工具 + `session_start` 自动激活。
**副作用**：
- `pi.registerTool({ name: "mvp_image_read", ... })`
- `pi.on("session_start", () => { setActiveTools(["mvp_image_read"]) })`
**匹配上层**：被 PI 启动时加载。

#### 工具配置

- **name**: `mvp_image_read`
- **label**: `读图`
- **parameters**: `{ path: string }`（必填）
- **promptGuidelines**:
  - 必传本地绝对路径
  - 不支持网络 URL
  - M3 支持多模态
  - 一次只读一张
- **promptSnippet**: `mvp_image_read: 读取并分析本地图片（需要完整绝对路径）`

#### execute 流程

1. `trim(path)`
2. `readLocalImage(trimmed)` → `{ mimeType, data }`
3. 返回 `content: [{ type: "image", mimeType, data }]`
4. `details.sizeKb` = `data.length * 3/4 / 1024`（base64 解码后字节数估算）

## 全局副作用

无（仅注册工具 + 激活，不挂 process 事件）。

## 匹配上层

- **PI 启动**：与 providers.ts 一起通过 `--extension` 加载
- **LLM 调用**：当 LLM 判断需要看图时调 `mvp_image_read`
- **上游数据**：`feishu-bot` image 事件经 `@file` 参数传入 PI 后，PI 内置 file processor 决定是否触发该工具
- **能力依赖**：`providers.ts` 中 M3 模型的 `input: ["text", "image"]` 是该工具的可用前提

## 变更日志

- 2026-06-03：新增工具，支持 M3 视觉能力
- 2026-06-03：ND-SPC v1.0 初版

## 待办

- `MEDIA_TYPE_MAP` 含 `.svg`，但 M3 不一定支持 SVG（待实际验证）
