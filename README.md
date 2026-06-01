# 企业 AI 助手 MVP

**基于 pi 框架的极简企业级 AI 助手**

## 核心能力

| 能力 | 说明 |
|-----|------|
| **国产大模型** | Deepseek / Kimi / MiniMax |
| **百万 token 上下文** | 长文档理解、深 度分析 |
| **网页阅读** | 获取实时信息 |

---

## 快速开始

### 1. 链接扩展

```bash
# 方式 A: 全局用户目录
mkdir -p ~/.pi/extensions
cp -r enterprise-mvp/.pi/extensions/* ~/.pi/extensions/

# 方式 B: 项目目录
mkdir -p <工作目录>/.pi/extensions
cp -r enterprise-mvp/.pi/extensions/* <工作目录>/.pi/extensions/
```

### 2. 配置环境变量

```bash
cp enterprise-mvp/.env.example ~/.env
# 编辑 ~/.env，填入 API Key
```

### 3. 启动 pi

```bash
source ~/.env
pi
```

### 4. 选择模型

在 pi 中输入：
```
/model deepseek
```
或
```
/model kimi
```
或
```
/model minimax
```

---

## 支持的模型

| 模型 | 提供商 | 上下文长度 | 特点 |
|-----|--------|-----------|------|
| Deepseek Chat | Deepseek | 100 万 token | 支持推理思考 |
| Deepseek Reasoner | Deepseek | 100 万 token | 强化推理 |
| Kimi 128K | Moonshot | 128K token | 长文档友好 |
| Kimi 200K | Moonshot | 200K token | 超长上下文 |
| MiniMax Text 01 | MiniMax | 100 万 token | 性价比高 |

---

## 可用工具

| 工具 | 功能 |
|-----|------|
| `web_fetch` | 获取网页内容，查询实时信息 |

---

## 文件结构

```
enterprise-mvp/
└── .pi/
    └── extensions/
        ├── enterprise-mvp.ts    # 主入口
        ├── providers.ts        # 模型注册
        └── tools/
            └── web-fetch.ts   # 网页工具
```

---

## 架构说明

```
┌─────────────────────────────────────────────────────────────┐
│                     pi 源代码 (只读)                        │
│  ┌─────────────────────────────────────────────────────┐  │
│  │  Extension System (扩展系统)                          │  │
│  │  - 自动扫描 .pi/extensions/ 目录                   │  │
│  │  - 调用扩展的默认导出函数                            │  │
│  └─────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                 你的扩展 (企业 AI 助手 MVP)                  │
│  ┌─────────────────────────────────────────────────────┐  │
│  │  registerProviders()    - 注册国产大模型              │  │
│  │  registerWebFetchTool() - 注册网页获取工具            │  │
│  │  getSystemPrompt()      - 定制系统提示词              │  │
│  └─────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

---

## 设计原则

1. **零侵入**: 不修改 pi 源代码
2. **解耦**: 扩展独立于 pi
3. **即插即用**: 放到 `.pi/extensions/` 即可

---

## 后续扩展

在 MVP 基础上，可以添加：
- 数据库查询工具
- 飞书/企微/钉钉集成
- 企业知识库搜索
- 自定义工作流
