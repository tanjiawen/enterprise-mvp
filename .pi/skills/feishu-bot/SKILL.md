---
name: feishu-bot
description: "飞书 Bot 集成。当用户提到飞书、钉钉、企业 IM、即时通讯集成时激活此 Skill。提供企业级 Agent 通过飞书机器人接入的能力说明和配置指引。"
disable-model-invocation: false
references: feishu-bot/src/server.ts
---

# 飞书 Bot 集成

## 架构概览

```
飞书用户 → 飞书服务器 → Webhook → Feishu Bot Server (3048)
                                        ↓
                                   Pi RPC Client
                                        ↓
                                   Pi Agent Core
                                        ↓
                                   响应文本
                                        ↓
                                   飞书消息
```

## 核心文件

| 文件 | 说明 |
|------|------|
| `feishu-bot/src/server.ts` | HTTP 服务器，接收飞书 Webhook |
| `feishu-bot/src/rpc-client.ts` | Pi RPC 客户端，stdin/stdout JSONL |
| `feishu-bot/src/session.ts` | 会话管理：openId → sessionId |
| `feishu-bot/src/formatter.ts` | 消息格式化：Pi → 飞书 |
| `feishu-bot/src/types.ts` | Pi RPC 事件类型定义 |

## 协议规范

### Pi RPC 事件处理

| 事件类型 | 处理方式 |
|----------|----------|
| `text_delta` | 收集流式片段 |
| `text` | 追加到缓冲 |
| `done` | 发送累积文本到飞书 |
| `extension_ui_request` | 转发选项给用户，自动响应 |
| `error` | 发送错误消息到飞书 |
| `tool_call/result` | 静默处理，不打扰用户 |

### 扩展 UI 请求处理

| method | 处理策略 |
|--------|----------|
| `select` | 发送选项列表，取第一项 |
| `confirm` | 默认确认 |
| `input` | 发送提示，超时 30s 取消 |
| `notify` | 显示通知 |
| `setStatus/setTitle` | 静默处理 |

## 安全性

### 签名验证

飞书事件签名验证（`FEISHU_BOT_TOKEN`）：
- **生产环境**：必须配置，否则任何人可伪造事件
- **开发环境**：可留空，但会显示警告

### 建议配置

```bash
FEISHU_BOT_TOKEN=<your_verify_token>  # 必填（生产环境）
```

## 启动方式

### 一键启动（推荐）

```bash
cd /Volumes/开发/我的开发/X/enterprise-mvp
./start.sh
```

自动启动：proxy (3047) → 飞书 Bot (3048) → Pi Agent (TUI)

### 单独启动飞书 Bot

```bash
cd /Volumes/开发/我的开发/X/enterprise-mvp/feishu-bot
npx tsx src/server.ts
```

## 飞书应用配置

1. 创建企业自建应用：[飞书开放平台](https://open.feishu.cn/app)
2. 添加「机器人」能力
3. 配置权限：
   - `im:message:send_as_bot`
   - `im:message.receive_v1`
4. 配置事件订阅：
   - `im.message.receive_v1`
5. 设置 Webhook URL：
   ```
   https://<your-public-domain>:3048/webhook
   ```

## 健康检查

```bash
curl http://localhost:3048/health
```

返回：`{"status": "ok", "sessions": N}`

## 日志查看

```bash
# 飞书 Bot 日志
tail -f /tmp/enterprise-mvp-proxy.log

# Pi RPC 日志（stderr）
# 启动时自动输出到终端
```
