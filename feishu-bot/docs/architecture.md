# 飞书 Bot × Pi Agent 集成架构

## 概述

企业 AI 助手以飞书机器人为前端界面，Pi Agent 为后端大脑，实现多用户 AI 对话服务。

```
┌─────────────────────────────────────────────────────────┐
│                        飞书客户端                          │
│   (私聊 / 群聊 @机器人)                                   │
└──────────────────────┬──────────────────────────────────┘
                       │ HTTP Webhook (events)
                       ▼
┌─────────────────────────────────────────────────────────┐
│                    Feishu Bot Server                     │
│  (feishu-bot/)                                         │
│                                                          │
│  ├── src/server.ts         HTTP 服务，接收飞书事件         │
│  ├── src/rpc-client.ts     Pi RPC 客户端（stdin/stdout）│
│  ├── src/session.ts        会话管理器（openId → sessionId）│
│  ├── src/formatter.ts      消息格式化器                   │
│  └── src/tools.ts          工具结果 → 飞书消息映射         │
└──────────────┬──────────────────────────────────────┬───┘
               │  stdin/stdout JSONL 协议              │
               ▼                                       │
┌─────────────────────────────────────────────────────────┐
│                  Pi Agent (RPC 模式)                     │
│  pi --mode rpc                                        │
│                                                          │
│  ├── enterprise-mvp 工具（query/fetch/mvp_image_read）  │
│  ├── enterprise-mvp Skills（web-search/result-presenter）│
│  └── MiniMax-M3 模型                                    │
└─────────────────────────────────────────────────────────┘
```

## 核心设计

### 1. Pi RPC 协议

Pi 以 `--mode rpc` 启动后，stdin/stdout 变为 JSONL 协议通道。

**发送命令（stdin）：**
```json
{"type":"prompt","message":"用户消息","sessionId":"sess_xxx"}
{"type":"interrupt"}
{"type":"newSession","sessionId":"sess_yyy"}
```

**接收事件（stdout）：**
```json
{"type":"text","text":"分析中..."}
{"type":"tool_call","tool":"query","id":"call_xxx","params":{...}}
{"type":"tool_result","tool":"query","id":"call_xxx","result":{...}}
{"type":"done","sessionId":"sess_xxx"}
```

### 2. 会话管理

| 飞书用户 | → sessionId | Pi 生命周期 |
|---------|------------|-------------|
| 首次对话 | feishu_{openId} | Pi 新建 session |
| 继续对话 | 复用同一 sessionId | 续接上下文 |
| 30分钟无活动 | session 保持（Pi 管理） | — |

### 3. 消息格式化

Pi 输出 → 飞书消息格式：

| Pi 输出类型 | 飞书消息 |
|------------|---------|
| text 流式 | 文本消息（markdown） |
| tool_call | 隐藏执行中状态 |
| tool_result | 精简摘要卡片 |
| 搜索结果 | 结构化数据卡片 |
| 图片 | 飞书图片消息 |
| 错误 | 文本消息（友好提示） |

### 4. 部署架构

```
一台服务器（物理机/云主机）
├── 3047 端口: proxy (search engines)
├── 3048 端口: feishu-bot HTTP server
└── Pi RPC: 子进程 (spawn / pi --mode rpc)
```

## 文件结构

```
feishu-bot/
├── package.json
├── tsconfig.json
├── src/
│   ├── server.ts          HTTP 服务 + 飞书事件路由
│   ├── rpc-client.ts      Pi RPC stdin/stdout 客户端
│   ├── session.ts         会话管理器
│   ├── formatter.ts       消息格式化（Pi → 飞书）
│   └── tools.ts           工具拦截与结果格式化
├── docs/
│   └── architecture.md    本文档
└── README.md
```

## 安全考虑

- 飞书 Webhook 验证签名
- Pi RPC 客户端本地 spawn，不对外暴露
- API Key 只在 Bot 环境变量中
- 飞书 bot token 和 sessionId 绑定
