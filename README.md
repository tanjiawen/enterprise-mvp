# 企业 AI 助手 MVP — 软件说明书

> 本文档是 enterprise-mvp 的完整使用和开发指南。
> 包含安装配置、使用方法、架构解析、扩展指南和学习路径。
> 配套源码含逐行中文注释，可作为 TypeScript + Agent 开发的学习参考。

---

## 目录

1. [项目概述](#1-项目概述)
2. [安装配置](#2-安装配置)
3. [快速开始](#3-快速开始)
4. [架构解析](#4-架构解析)
5. [使用指南](#5-使用指南)
6. [模块详解](#6-模块详解)
7. [扩展开发](#7-扩展开发)
8. [学习路径](#8-学习路径)
9. [故障排查](#9-故障排查)
10. [更新日志](#10-更新日志)

---

## 1. 项目概述

### 1.1 这是什么

enterprise-mvp 是基于 **pi framework** 的企业级 AI 助手扩展。

pi 是一个开源的**自扩展编程 agent**，由 Mario Zechner（libGDX 联合作者）开发和维护。它本身提供了 agent runtime、多 provider LLM 抽象、内置工具链（TUI/bash/文件操作）和扩展系统。

enterprise-mvp 在 pi 之上**追加**了国产大模型支持和第一个企业工具，让 pi 能用 MiniMax、DeepSeek、Kimi，并具备网页抓取能力。

### 1.2 核心理念

**零侵入**：不修改 pi 源代码，只通过 pi 公开的 ExtensionAPI 注册扩展内容。

**渐进式**：从最简单的单工具扩展起步，随着需求增长逐步叠加新能力。

**学习驱动**：所有源码含完整中文注释，可作为 TypeScript 和 Agent 开发的实战教材。

### 1.3 技术选型

| 技术 | 用途 | 为什么选它 |
|---|---|---|
| TypeScript | 开发语言 | pi 本身是 TS 项目，扩展也用 TS，保持一致 |
| pi ExtensionAPI | 扩展机制 | pi 提供的唯一扩展入口，不侵入源码 |
| Node.js fetch | HTTP 请求 | Node 18+ 内置，无需额外依赖 |
| 正则表达式 | HTML 解析 | 零依赖，适合学习 HTML 结构和正则 |
| Anthropic Messages API | 模型通信 | MiniMax 兼容此协议，复用 pi-ai 已有客户端 |
| OpenAI Responses API | 模型通信 | DeepSeek / Kimi 兼容，复用 pi-ai 已有客户端 |

---

## 2. 安装配置

### 2.1 前置要求

- Node.js >= 22.19.0
- 已克隆 pi-enterprise 到本地（见 pi README）
- 至少一个国产大模型的 API Key

### 2.2 安装扩展文件

```bash
# 全局安装（所有项目共用，适合固定使用）
mkdir -p ~/.pi/extensions
cp -r /Volumes/开发/我的开发/X/enterprise-mvp/.pi/extensions/* ~/.pi/extensions/

# 项目安装（仅当前项目生效，适合项目专属配置）
mkdir -p <工作目录>/.pi/extensions
cp -r /Volumes/开发/我的开发/X/enterprise-mvp/.pi/extensions/* <工作目录>/.pi/extensions/
```

> 扩展文件名是 `index.ts`，pi 会自动扫描 `.pi/extensions/` 目录并加载所有 `.ts` 文件。

### 2.3 配置环境变量

```bash
cp /Volumes/开发/我的开发/X/enterprise-mvp/.env.example ~/.env
```

编辑 `~/.env`，填入你的 API Key：

```bash
# MiniMax 国内节点（必填，minimax-cn provider 使用）
MINIMAX_CN_API_KEY=sk-cp-xxxxx

# DeepSeek 国内节点（可选，deepseek-cn provider 使用）
DEEPSEEK_API_KEY=sk-xxxxx

# Kimi/Moonshot 国内节点（可选，kimi-cn provider 使用）
KIMI_API_KEY=sk-xxxxx
```

> `$变量名` 语法是 pi 的占位符机制：运行时会自动替换为环境变量值。
> 配置后记得 `source ~/.env` 让当前 shell 加载变量。

### 2.4 验证安装

```bash
cd /Volumes/开发/我的开发/X/pi-enterprise
./pi-test.sh
```

进入后输入 `/extensions`，应该能看到 `index` 扩展已加载。

---

## 3. 快速开始

### 3.1 启动 pi

```bash
source ~/.env
cd /Volumes/开发/我的开发/X/pi-enterprise
./pi-test.sh
```

### 3.2 选择模型

```
/model minimax-cn    # MiniMax M2.7（推荐，推理能力强）
/model deepseek-cn  # DeepSeek Chat 或 Reasoner
/model kimi-cn      # Kimi 200K（超长上下文）
```

### 3.3 第一个任务：让 agent 抓网页

```
请帮我获取这篇技术博客的内容：https://example.com/my-post
```

pi 会调用 `web_fetch` 工具，提取标题、描述和正文返回。

### 3.4 第一个任务：让它解释代码

```
这个函数是做什么的？
function add(a: number, b: number): number {
  return a + b;
}
```

模型会直接回答（不需要工具）。

---

## 4. 架构解析

### 4.1 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                        pi framework                              │
│                                                                 │
│   ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐   │
│   │  pi-agent-   │  │   pi-ai      │  │    pi-tui        │   │
│   │  core        │  │  (provider    │  │  (terminal UI)   │   │
│   │  (runtime)   │  │   抽象层)     │  │                  │   │   │
│   └──────────────┘  └──────────────┘  └──────────────────┘   │
│                                                                 │
│   ┌────────────────────────────────────────────────────────┐   │
│   │  Extension System（扩展系统）                            │   │
│   │  · 自动扫描 ~/.pi/extensions/                          │   │
│   │  · 加载每个 .ts 文件的 export default 函数             │   │
│   │  · 把 ExtensionAPI 实例（pi）传入扩展                  │   │
│   └────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                  enterprise-mvp 扩展                             │
│                                                                 │
│   index.ts                                                     │
│   ├── registerProviders()  ──► 注册 minimax-cn / deepseek-cn /  │
│   │                             kimi-cn 三个 provider           │
│   ├── registerWebFetchTool() ──► 注册 web_fetch 网页工具        │
│   └── registerEvents()      ──► 订阅 before_agent_start 等事件  │
│                                    注入系统提示词、发送启动通知   │
│                                                                 │
│   tools/web-fetch.ts（工具实现）                                │
│   └── registerWebFetchTool()                                    │
│       ├── URL 校验                                              │
│       ├── fetch（超时 10s + 流式读取防内存溢出）               │
│       ├── Content-Type 校验                                     │
│       ├── 调用 html-parser 提取内容                             │
│       └── 组装结果返回                                          │
│                                                                 │
│   utils/html-parser.ts（解析器）                                │
│   ├── decodeHtmlEntities()  ──► HTML 实体 → 普通字符            │
│   ├── extractTitle()        ──► 提取标题（og:title → title → h1）
│   ├── extractDescription()   ──► 提取描述（og:description → meta）
│   ├── detectSPA()            ──► SPA 检测                       │
│   └── extractMainContent()   ──► 剥标签 + 截断                 │
└─────────────────────────────────────────────────────────────────┘
```

### 4.2 数据流：一次 web_fetch 调用

```
用户输入：
"请获取 https://example.com 的内容"

        │
        ▼
pi agent-loop
        │
        ▼  LLM 判断"需要调用 web_fetch 工具"
tool_call 消息
        │
        ▼
web-fetch.ts execute() 被调用
        │
        ├── URL 校验（格式、协议）
        │
        ├── fetch(url, { timeout: 10s, max: 10MB })
        │         │
        │         ├── HTTP 请求发出
        │         ├── 逐块读取响应体
        │         ├── 累计字节数 > 10MB → 中断
        │         └── 10s 内无响应 → 超时
        │
        ├── Content-Type 不是 HTML → 报错
        │
        ├── html-parser 解析
        │    ├── extractTitle(html)       → "Example Domain"
        │    ├── extractDescription(html)  → "这是示例页面"
        │    ├── extractMainContent(html) → "欢迎访问..."
        │    └── detectSPA(html)          → false
        │
        └── 组装结果
             ├── ## Example Domain
             ├── 📝 这是示例页面
             ├── 📎 来源: https://example.com
             └── [正文内容]

        │
        ▼
tool_result 消息回到 agent-loop
        │
        ▼
LLM 看到工具结果，生成最终回答
        │
        ▼
TUI 显示给用户
```

---

## 5. 使用指南

### 5.1 模型选择建议

| 场景 | 推荐模型 | 原因 |
|---|---|---|
| 日常问答 | MiniMax M2.7 | 推理能力强，性价比高 |
| 复杂分析/代码 | DeepSeek Reasoner | 1M 上下文 + 强化推理 |
| 超长文档理解 | Kimi 200K | 200K 上下文，适合整本书 |
| 快速简单任务 | Kimi 8K | 速度快，成本低 |

### 5.2 web_fetch 工具使用技巧

**适合抓取的页面**：
- 技术文档（MDN、Vite 文档、React 文档）
- API 参考文档
- 静态博客（Hexo、Jekyll、Hugo 生成的站点）
- Wikipedia、官方公告页

**不适合抓取的页面**（会提示内容不完整）：
- 腾讯新闻、新浪微博（JS 渲染，SPA）
- 需要登录才能看内容的页面
- PDF/图片为主的页面

**prompt 参数（将来扩展）**：
目前 `prompt` 参数保留但未实现。
将来可以让 LLM 通过 prompt 指定"只提取价格信息"或"只提取代码示例"，
实现更精细的定向提取。

### 5.3 与 pi 内置工具的关系

| 工具 | 来源 | 说明 |
|---|---|---|
| bash / read / write / edit | pi 内置 | 完整的文件操作和命令执行 |
| grep / find / ls | pi 内置 | 代码搜索和目录浏览 |
| web_fetch | enterprise-mvp | **我们新增的**，网页抓取 |
| 其他 | 待扩展 | 数据库查询、IM 集成等 |

---

## 6. 模块详解

### 6.1 index.ts — 扩展入口

**核心职责**：作为 pi 扩展的 main 函数被调用，注册所有 provider、工具和事件。

**关键设计**：
- `export default function (pi: ExtensionAPI)` — pi 加载器的入口约定
- `pi.registerProvider()` — 向 pi 注册模型供应商
- `pi.registerTool()` — 向 pi 注册工具（由 web-fetch.ts 调用）
- `pi.on("before_agent_start", ...)` — 追加系统提示词
- `pi.on("session_start", ...)` — 会话启动时发通知

**扩展点**：
- 新增 provider：在 `registerProviders()` 里加 `pi.registerProvider()` 调用
- 新增工具：在 `tools/` 创建新文件，导出 `registerXxxTool()`，在 index.ts 调用
- 新增事件处理：在 `registerEvents()` 里加 `pi.on()` 调用

### 6.2 tools/web-fetch.ts — 工具实现

**核心职责**：实现 web_fetch 工具的完整逻辑。

**关键设计**：
- `AbortController` + `setTimeout` 实现 10 秒超时
- `response.body.getReader()` 流式读取，防止大文件撑爆内存
- 逐块累计字节数，实时判断是否超限
- 多层防御：格式校验 → 协议校验 → HTTP 状态校验 → Content-Type 校验 → 大小校验

**返回值格式**：
```ts
{
  content: [{ type: "text", text: "..." }],  // LLM 看到的内容
  details: { title, description, url, isSPA, contentLength }
  // details 不发给 LLM，只给 TUI 渲染用
}
```

**可扩展方向**：
- `prompt` 参数实现：把 prompt 作为指令传给 LLM 做二次提取
- 添加 `headers` 参数：支持携带 Cookie 访问需要登录的页面
- 添加 `selector` 参数：支持 CSS 选择器提取特定区块

### 6.3 utils/html-parser.ts — HTML 解析器

**核心职责**：将原始 HTML 字符串转换为结构化的纯文本信息。

**各函数说明**：

| 函数 | 输入 | 输出 | 关键正则 |
|---|---|---|---|
| `decodeHtmlEntities()` | `&lt;div&gt;` | `<div>` | `&[a-z]+;` / `&#(\d+);` |
| `extractTitle()` | HTML | 标题字符串 | `property=["']og:title["']` |
| `extractDescription()` | HTML | 描述字符串 | `property=["']og:description["']` |
| `detectSPA()` | HTML | `true` / `false` | `data-reactroot`, `ng-app` 等 |
| `extractMainContent()` | HTML | 正文字符串（最多 8000 字） | `<script>.*?</script>` |

**SPA 检测逻辑**：
```
IF 全文文本量 < 500 字符 → true（空页面）
IF 有 Angular/React/Vue/Next.js 框架标记 AND body 文本 < 200 → true
ELSE → false
```

---

## 7. 扩展开发

### 7.1 如何新增一个工具

以新增 `calc`（计算器）工具为例：

**步骤 1**：创建 `tools/calc.ts`

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function registerCalcTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "calc",
    label: "计算器",
    description: "执行数学表达式计算，支持加减乘除和括号",
    parameters: {
      type: "object",
      properties: {
        expression: {
          type: "string",
          description: "数学表达式，如 2 + 3 * 4",
        },
      },
      required: ["expression"],
    },
    async execute(_toolCallId, params) {
      try {
        // 注意：eval 在生产环境不安全，这里仅为示例
        const result = Function(`"use strict"; return (${params.expression})`)();
        return {
          content: [{ type: "text", text: `${params.expression} = ${result}` }],
          details: { expression: params.expression, result },
        };
      } catch {
        throw new Error(`无效的表达式：${params.expression}`);
      }
    },
  });
}
```

**步骤 2**：在 `index.ts` 中调用

```typescript
import { registerCalcTool } from "./tools/calc.ts";

export default function (pi: ExtensionAPI): void {
  registerProviders(pi);
  registerWebFetchTool(pi);
  registerCalcTool(pi);  // ← 加这一行
  registerEvents(pi);
}
```

**步骤 3**：重新加载

在 pi 中输入 `/reload`，然后使用：

```
请用 calc 工具帮我算一下 (12 + 8) * 3
```

### 7.2 如何新增一个事件处理

订阅 `tool_call` 事件，在每次工具调用前执行检查：

```typescript
// 在 registerEvents() 中添加：
pi.on("tool_call", async (event, ctx) => {
  // 拦截 rm -rf 等危险操作
  if (event.toolName === "bash") {
    const cmd = event.arguments?.command ?? "";
    if (/rm\s+(-rf|-rf \/|--no-preserve-root)/.test(cmd)) {
      ctx.ui.notify("检测到危险命令，已拦截", "warning");
      return { block: true, reason: "禁止执行删除根目录的命令" };
    }
  }
  // 返回 undefined 表示不拦截，正常执行
});
```

### 7.3 如何新增一个 Provider

参考 `registerProviders()` 中的 `deepseek-cn` 示例，核心是：

```typescript
pi.registerProvider("your-provider-id", {
  name: "你的模型",
  baseUrl: "https://your-api-endpoint.com",
  apiKey: "$YOUR_API_KEY",
  api: "openai-responses",  // 或 "anthropic-messages"
  models: [
    {
      id: "your-model-id",
      name: "你的模型名",
      reasoning: true,       // 是否支持推理
      input: ["text"],        // 输入模态
      contextWindow: 100000,  // 上下文大小
      maxTokens: 8000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
  ],
});
```

---

## 8. 学习路径

本项目是 TypeScript 和 Agent 开发的实战教材。以下是推荐学习顺序：

### 第一阶段：TypeScript 基础（参考 html-parser.ts）

| 学习点 | 在代码中的位置 | 练习 |
|---|---|---|
| 类型标注 | `const MAX = 8000` | 给变量加 `: number` |
| 函数签名 | `function decodeHtmlEntities(text: string): string` | 写一个类似函数 |
| 正则表达式 | `/&amp;/gi, "&"` | 理解正则元字符 |
| 字符串方法 | `.replace().replace()` | 链式调用的作用 |
| 模块导出 | `export function ...` | 写一个工具函数并导出 |

### 第二阶段：异步编程（参考 web-fetch.ts）

| 学习点 | 在代码中的位置 | 练习 |
|---|---|---|
| async/await | `async execute(...)` | 把同步函数改异步 |
| Promise | `fetch()` 返回 Promise | 理解 .then vs await |
| AbortController | 超时控制 | 写一个 5 秒超时的 fetch |
| Error 处理 | `try/catch` 分层 | 每个 catch 触发的条件 |

### 第三阶段：pi ExtensionAPI（参考 index.ts）

| 学习点 | 在代码中的位置 | 练习 |
|---|---|---|
| registerProvider | `pi.registerProvider()` | 注册一个假模型 |
| registerTool | `pi.registerTool()` | 写一个新工具 |
| 事件订阅 | `pi.on("before_agent_start", ...)` | 订阅一个未用的事件 |
| 类型扩展 | `ExtensionAPI` 参数 | 查 ExtensionAPI 有哪些方法 |

### 第四阶段：Agent 架构（参考 pi-enterprise）

| 资源 | 位置 | 说明 |
|---|---|---|
| hello.ts | pi-enterprise/examples/extensions/hello.ts | 最小扩展，26 行 |
| permission-gate.ts | pi-enterprise/examples/extensions/ | 工具拦截，权限门 |
| agent-loop.ts | pi-enterprise/packages/agent/src/ | Agent 循环核心逻辑 |
| extensions.md | pi-enterprise/docs/ | pi 扩展完整文档 |

---

## 9. 故障排查

### Q：输入 `/model minimax-cn` 提示 "model not found"

**原因**：可能环境变量没有正确加载，或 API Key 有误。

**排查步骤**：
```bash
# 1. 确认变量已加载
echo $MINIMAX_CN_API_KEY

# 2. 如果为空，重新加载
source ~/.env
echo $MINIMAX_CN_API_KEY

# 3. 确认 key 有值（应该不以 sk-xxx 开头或结尾）
```

### Q：web_fetch 返回空内容

**原因**：目标页面是 SPA（JS 渲染）。

**解决**：直接粘贴页面内容给 agent，而不是用 web_fetch。

### Q：web_fetch 超时

**原因**：目标网站响应慢，或网络问题。

**解决**：
- 换一个更稳定的网站测试
- 检查网络代理是否影响

### Q：扩展加载失败

**排查步骤**：
```bash
# 1. 检查文件是否存在
ls ~/.pi/extensions/index.ts

# 2. 在 pi 中重新加载
/reload

# 3. 检查是否有语法错误（独立编译测试）
cd ~/.pi/extensions
npx tsc --noEmit index.ts
```

---

## 10. 更新日志

### v0.1.0（当前版本）

**新增功能**：
- 注册 MiniMax CN / DeepSeek CN / Kimi CN 三个 provider
- 实现 web_fetch 网页获取工具（超时保护 + 流式读取）
- 注入企业助手系统提示词
- 会话启动通知

**代码改进**：
- 单文件拆分为 index.ts + tools/ + utils/ 三个模块
- HTML 解析器重写，支持 og:title/description 优先级
- SPA 检测（Angular / React / Vue / Next.js）
- 响应体大小限制（10MB max）
- fetch 超时保护（10s）
- Content-Type 校验
- 完整中文注释

**文档**：
- 本软件说明书
- README 重写，代码与文档完全对齐

---

*本项目遵循 MIT 许可证。作为学习参考，欢迎自由使用和改进。*
