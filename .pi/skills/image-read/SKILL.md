---
name: image-read
description: >
  多模态图片读取与视觉分析。
  当用户提供图片路径、需要识别图片内容、提取图片中的文字或数据时使用。
  MiniMax-M3 支持图片输入，本工具将本地图片以 base64 形式传给 LLM 进行视觉分析。
references: .pi/extensions/read-image.ts
---

# Image Read

## 工具

| 工具 | 功能 |
|------|------|
| **mvp_image_read** | 读取本地图片（支持 JPEG/PNG/GIF/WebP/SVG/BMP），以 base64 形式传给 LLM 分析 |

## 调用方式

```typescript
mvp_image_read(path: string)
```

**参数**：
- `path`：本地图片的完整绝对路径（如 `/Users/xxx/photo.jpg`）

## 工作流

1. 用户提供图片路径
2. 调用 `mvp_image_read(path="完整绝对路径")`
3. LLM 自动分析图片内容并输出描述

## 注意事项

- **仅支持本地图片**，必须是完整绝对路径
- 不支持网络 URL（使用 `fetch` 抓取网页后再读图）
- 每次只读一张图片
- 仅限 MiniMax-M3 模型使用（M2.7 不支持图片输入）

## 使用场景

- 识别截图中的错误信息
- 提取照片中的文字或数据
- 分析图表、表格、票据内容
- 读取证件、文件扫描件
