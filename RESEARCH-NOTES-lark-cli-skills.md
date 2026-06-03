# lark-cli 专项研究：SKILL 体系 + 文档架构 + 设计哲学

> 研究对象：`/Volumes/开发/Infrastructure/references/lark-cli` 的 SKILL.md（24 份）+ docs/（21 份）+ 7 份深度分析
> 配套阅读：`RESEARCH-NOTES-lark-cli.md`（源码架构总览）
> 研究日期：2026-06-03

## 0. 资源全景

| 类别 | 数量 | 备注 |
|---|---|---|
| `SKILL.md` | 24 | 含 lark-shared（基础）+ lark-skill-maker（元 skill）+ 22 业务/工作流 |
| `skills/*/references/*.md` | 234 | 每个 shortcut 一份参考文档 |
| `docs/*.md` | 21 | 正式文档体系（PRD、ADR、FMEA、SOP…） |
| 根目录深度分析 | 7 | arc42、源码规范、Go 对话录、LJG、SEMBLE、陪跑方案、CHANGELOG |

**关键认知**：lark-cli 的**真正产出**不只是 211K 行 Go 代码，而是**「Go 二进制 + 24 份 SKILL.md + 17 个业务域的 shortcut + 7 份架构文档」**这一整套。代码只是 substrate，技能与文档是给 AI Agent 读的合约。

## 1. SKILL.md 格式规范（24 份的共性提炼）

### 1.1 严格 frontmatter

```yaml
---
name: lark-im                    # 必须以 lark- 开头
version: 1.0.0                   # semver
description: "飞书即时通讯：收发消息和管理群聊。当用户需要发消息、查看或搜索聊天记录时使用。"
metadata:
  requires:
    bins: ["lark-cli"]            # 运行时依赖
  cliHelp: "lark-cli im --help"   # 自查命令（可选）
---
```

**description 是触发器**——agent 看到用户输入时，靠这段 description 决定要不要 Read 这个 skill。所以**"当用户需要 X 时使用"** 句式几乎所有 skill 都有，描述里嵌入关键词是触发的关键。

### 1.2 强制首段：CRITICAL preamble

```markdown
**CRITICAL — 开始前 MUST 先用 Read 工具读取 [`../lark-shared/SKILL.md`](../lark-shared/SKILL.md)，其中包含认证、权限处理**
```

每个业务域 skill 都**必须**首句引用 lark-shared。这是"分层知识架构"——基础认证、身份切换、权限处理在 shared 一次学完，业务域只学自己的部分。

**对比 pi / enterprise-mvp**：我们可以照搬这个分层——`pi-shared/SKILL.md` 写框架公约，每个 channel 写自己的扩展。

### 1.3 决策树优先（lark-markdown 范例）

lark-markdown 在第一段直接放"快速决策"：

```markdown
- 用户要**上传、创建一个原生 `.md` 文件**，使用 `lark-cli markdown +create`
- 用户要**读取 Drive 里某个 `.md` 文件内容**，使用 `lark-cli markdown +fetch`
- 用户要**覆盖更新 Drive 里某个 `.md` 文件内容**，使用 `lark-cli markdown +overwrite`
- 用户要把本地 Markdown **导入成在线新版文档（docx）**，不要用本 skill，改用 `lark-drive`
- 用户要对 Markdown 文件做 **rename / move / delete**，不要留在本 skill，切到 `lark-drive`
```

**洞见**：skill 之间用**显式跳转**描述边界，不要让 agent 自己猜。`"不要用本 skill，改用 X"` 是反 negative example。

### 1.4 Shortcut 优先

每个 skill 都有一个 Shortcut 列表（带 `references/` 链接）：

| Shortcut | 说明 |
|----------|------|
| [`+create`](references/lark-markdown-create.md) | Create a Markdown file in Drive |
| [`+fetch`](references/lark-markdown-fetch.md) | Fetch a Markdown file from Drive |
| [`+overwrite`](references/lark-markdown-overwrite.md) | Overwrite an existing Markdown file in Drive |

每个 shortcut 文档结构高度一致：
- **Prerequisite 引用** lark-shared
- **API 映射**（如 `POST /open-apis/im/v1/messages`）
- **10+ 命令示例**（覆盖常见 case）
- **参数表**（Required / Limits / Description）
- **AI Usage Guidance**（"当...时用 two-step flow"）

### 1.5 workflow-* skill：多步编排范式

`lark-workflow-standup-report/SKILL.md` 是一份"多 shortcut 编排"的工作流 skill：

```markdown
## 工作流
{date} ─┬─► calendar +agenda [--start/--end] ──► 日程列表
        └─► task +get-my-tasks [--due-end]    ──► 未完成待办
                    │
                    ▼
              AI 汇总（时间转换 + 冲突检测 + 排序）──► 摘要
```

**关键设计**：
- **适用场景**段先列 5-6 个用户原话触发器（"今天有什么安排" / "开工摘要" 等）
- **前置条件**段显式声明"仅支持 user 身份"+"需要哪些 auth login"
- **Step 1/2/3** 每步有具体命令、参数、注意事项
- **注意**段常提"AI 心算日期会出错，必须用 date 命令"

**对比 enterprise-mvp feishu-bot**：我们的 `/xxx` 斜杠命令做的事和这个很像（把 agent 的"理解"翻译成具体的 API 调用），但目前**没有写成 markdown skill**——agent 看不到这个 workflow。**借鉴：把常用工作流（开早会、写日报、订会议室…）写进 skill 目录，让 agent 直接用。**

### 1.6 lark-skill-maker：让 agent 自己造 skill 的元 skill

```markdown
# Skill Maker
基于 lark-cli 创建新 Skill。Skill = 一份 SKILL.md，教 AI 用 CLI 命令完成任务。

## 关键原则
- **description 决定触发** — 包含功能关键词 + "当用户需要...时使用"
- **认证** — 说明所需 scope，登录用 `lark-cli auth login --domain <name>`
- **安全** — 写入操作前确认用户意图，建议 `--dry-run` 预览
- **编排** — 说明数据传递、失败回滚、可并行步骤
```

**这是最值得借鉴的设计**——把"如何写 skill"自己写成一个 skill。这样：
- 任何 agent 都能扩展
- 写 skill 的人有模板，不靠记忆
- 知识元循环（skill 教如何造 skill）

**对比 pi / enterprise-mvp**：我们有 ND-SPC（Node Description Specification）但没"教如何写 ND-SPC 的 skill"。可以做一个 `pi-howto-write-spc/SKILL.md`。

## 2. LJG 体系：14 个认知技能（lark-cli's "灵魂"）

> LJG = "Lark Judgement Guide"（推测）。**和 lark-cli 的 24 业务域 skill 是两套并行的体系**。

### 2.1 14 个 Skill

| # | Skill | 隐喻 | 触发词 | 输出 | 大小 |
|---|-------|------|--------|------|------|
| 1 | ljg-arch | 建筑审计师 | 架构审查、review architecture | org | 4.8 KB |
| 2 | ljg-diagnose | 急诊医生 | 诊断、debug、排查 | commit/org | 7.2 KB |
| 3 | ljg-tdd | 质量门神 | TDD、红绿循环 | 代码 | 4.3 KB |
| 4 | ljg-card | 铸模工匠 | 铸、视觉笔记 | PNG | 4.0 KB |
| 5 | ljg-invest | 看相人 | 投资分析 | org | 6.0 KB |
| 6 | ljg-learn | 概念解剖师 | 解剖概念、learn | org | 2.9 KB |
| 7 | ljg-paper | 思想猎手 | 读论文、paper | org | 20.6 KB |
| 8 | ljg-plain | 白话翻译 | 白话说、grok | org | 4.8 KB |
| 9 | ljg-present | 演讲铸造器 | 高桥流、present | HTML | 18.0 KB |
| 10 | ljg-qa | 提问机 | 问答、Q&A | org | 4.2 KB |
| 11 | ljg-rank | 降秩引擎 | 降秩、找秩 | org | 17.4 KB |
| 12 | ljg-roundtable | 圆桌主持人 | 圆桌、辩论 | org | 5.7 KB |
| 13 | ljg-think | 追本之箭 | 想透、追本 | org | 2.8 KB |
| 14 | tjw-analyze | 全量分析师 | 源码分析、arc42 | 项目目录 md | 19.1 KB |

### 2.2 三种流程模式

| 模式 | 形状 | 适用 |
|------|------|------|
| **循环型** | plan → execute → check → refactor | tdd, diagnose |
| **漏斗型** | 宽泛 → 逐层收窄 → 核心输出 | think, rank, paper |
| **铸造型** | 原料 → 提炼 → 模具 → 成品 | present, card, invest |

### 2.3 9 条贯穿全体系的铁律

| 铁律 | 体现 |
|------|------|
| **口语检验** | "你会这样跟朋友说话吗？" |
| **零术语** | 先大白话落地，再顺带提术语 |
| **一句一事** | 每句只推一步，长句拆短 |
| **具体** | 名词看得见，动词有力气 |
| **不填充** | 删开场白、拐杖词、夸大象征 |
| **找骨不找皮** | 不满足于表面答案 |
| **反 AI 腔** | 主动对抗 AI 默认输出模式 |
| **中文母语写作** | 汪曾祺式凝练，反翻译腔 |
| **行为 > 知识** | 输出"能用"的东西，不是"能想"的感慨 |

### 2.4 Skill 关联网络（精心设计）

**纵向深化链**：
```
think → learn → rank → plain（理解/学习/简化/外行化）
paper → qa → plain（读论文 → 抽问答 → 白话）
diagnose → tdd → arch（调试 → 重构 → 审计）
invest → roundtable（投资 → 压力测试）
present → card（演讲 → 视觉化）
```

**互补矩阵**（9 种有意义的组合）：

| 组合 | 场景 | 效果 |
|------|------|------|
| think + rank | 追本质 → 找生成器 | "为什么" → "由什么构成" |
| paper + qa + plain | 读论文 → 抽问答 → 白话 | 知识的三次萃取 |
| diagnose + arch | 修 bug → 审计架构 | 治标 → 治本 |
| present + card | 演讲 HTML → 关键页 PNG | 演讲 + 视觉传播 |

**这是 LJG 体系最值得借鉴的设计**：**不是 14 个孤立 skill，而是一张有意识设计的网络**。每个 skill 知道自己处于网络哪个位置，可以和谁组合。

### 2.5 借鉴到 enterprise-mvp / pi

LJG 不是"做飞书"用的，是"做认知"用的。我们可以提炼**PI 的认知 skill 子集**：

- pi-think（追本之箭）— pi 在面对复杂任务时纵向深钻
- pi-tdd（红绿循环）— 测试驱动开发
- pi-diagnose（急诊医生）— 系统性调试
- pi-arch（建筑审计师）— 架构审查
- pi-plain（白话翻译）— 把代码逻辑讲给非工程师听

每个 skill 是**一段 system prompt 模板 + 几个触发短语 + 输出格式约束**。可以做一个 `pi-cognitive-skills/` 仓库。

## 3. 文档架构：21 份 docs/ 的组织智慧

### 3.1 文档索引（docs/00-文档索引与维护规范.md）

文档被显式编号：

| 编号 | 标题 | 维护者 | 更新频率 |
|------|------|--------|----------|
| 01 | PRD 产品需求文档 | 产品经理 | 每季度 |
| 02 | 用户故事地图 | 产品经理 | 每季度 |
| 03 | 非功能需求与 SLA | 架构组 | 季度/随重构 |
| 04 | 架构概览 (arc42) | 架构组 | 季度/随重构 |
| 05 | CLI 输出契约 | 协议组 | 随接口变更 |
| 06 | 事件协议规范 | 协议组 | 随协议变更 |
| 07 | 源码规范分析 | 技术委员会 | 半年 |
| 08 | Go 语言深度对话 | 架构组 | 一次性 |
| ... | | | |
| 21 | 鲁棒性评估 | 架构组 | 季度 |

**洞见**：
- 编号就是文档的"版本号"——读者一看 21 就知道这是后出的、专项的
- 每个文档都标注**维护者**和**更新频率**——避免"谁负责"扯皮
- 04 / 07 / 08 是**外部引用**（在根目录），不是 docs/ 内部——这暗示"最重头的文档需要单独放"

### 3.2 ADR 模板（15-ADR架构决策日志.md）

每个 ADR 有：
- ID、标题、状态（已采纳/已弃用/已替代）
- 上下文（为什么需要决策）
- 决策（选了啥）
- 正向/负向后果
- **被拒绝的替代方案**（带维度对比表）

**这是 lark-cli 给我最大的方法论冲击**——他们**认真记录每个决策为什么被拒绝**。例如 ADR-001 "元数据驱动 API 注册" 拒绝了两个方案：

- **替代方案 A：代码生成**（go generate）
  - 优点：编译时类型检查
  - 缺点：生成代码 20 万行，调试困难
  - 拒绝原因：增加了构建步骤复杂度，破坏"无需改 Go 代码"的核心目标

- **替代方案 B：手写每个 API**
  - 优点：完全类型安全
  - 缺点：6 人月工作量，新 API 持续涌入无法维护

**对比我们**：ND-SPC 引入时，我们记录了"为什么用 YAML frontmatter"吗？记录了"为什么不直接用 TS doc comment"吗？**借鉴：enterprise-mvp 应该开始写 ADR**，记录每个架构决策的"被拒绝方案"。

### 3.3 FMEA 模板（18-故障模式与影响分析FMEA.md）

8 大模块 × 故障模式 × RPN（Risk Priority Number = S × O × D）。

**洞见**：把"哪里会坏"显式化。比如：
- 故障：UAT 过期，refresh 失败
- 严重度 S = 9（用户立即看到功能不可用）
- 发生率 O = 5（90 天一次）
- 检测度 D = 3（错误信息明确）
- RPN = 135 → 中等风险，需要监控

**对比 enterprise-mvp**：feishu-bot 的 7-8 个核心模块（message loop / active runs / process pool / adapter / policy / fingerprint / card render）每个的 FMEA 都没写。**借鉴：写一份 `feishu-bot-FMEA.md`，找出 RPN 最高的 3 个故障模式。**

### 3.4 SOP 模板（19-标准操作程序SOP.md）

18 个 SOP 覆盖 5 类场景：
- 日常运维
- 事件响应
- Sidecar 维护
- 升级流程
- 安全事件

**每个 SOP 写得像"操作清单"**：触发条件 → 检测方法 → 应急步骤 → 升级路径 → 复盘模板。

**对比 enterprise-mvp**：feishu-bot 出问题时我们怎么办？目前是临场翻代码。**借鉴：写一份 `feishu-bot-incident-response.md`，至少覆盖：用户收不到消息、agent 卡死、token 过期、消息堆积。**

## 4. 威胁模型与安全架构（08 + ADR-004）

### 4.1 信任边界

```
用户终端
  ↓
CLI 主进程（沙箱）───  IPC（加密）
  ↓
Sidecar 安全代理
  ├── Token 保险箱（内存加密）
  ├── 请求签名引擎（HMAC-SHA256）
  └── 内容安全检查器（正则 + AI）
  ↓
飞书 API 网关
```

**关键原则**：
- **令牌永不进沙箱**——沙箱里只有 sentinel placeholder
- **请求必须签名**——防篡改防重放
- **60s 漂移窗口**——防时钟漂移的同时限制重放
- **协议版本在 canonical string 第一字段**——v1/v2 不会混淆

### 4.2 STRIDE 威胁表

| 威胁 | 类别 | 缓解 |
|------|------|------|
| 沙箱被攻破，泄漏 token | Information Disclosure | Token 不进沙箱 |
| 攻击者重放 5 分钟前签名过的请求 | Tampering/Repudiation | 60s 漂移窗口 + canonical request |
| 沙箱修改 PathAndQuery 但保留签名 | Tampering | PathAndQuery 在 canonical 字段 |
| sidecar 进程崩溃 | Denial of Service | 自恢复守护（21-鲁棒性 §8） |
| 恶意 agent 传 `../../etc/passwd` | Elevation of Privilege | SafeInputPath 拒绝 |

**对比 enterprise-mvp**：我们的 feishu-bot 把 app_secret 存在环境变量里，docker compose 起来时直接读。这等于**没有凭证隔离**。如果飞书 bot 本身被 prompt 注入攻击，攻击者可以拿到 secret 然后用 app 身份发任意消息。

**借鉴路径**：
1. **短期**：把 app_secret 移到 macOS keychain（lark-cli 的 `internal/keychain/keychain_darwin.go`）
2. **中期**：写一个 `feishu-bot-sidecar` 进程，bot 通过 HTTP 调它转发请求
3. **长期**：构建时支持 `feishubot_sidecar` build tag（仿 lark-cli 的 `authsidecar`）

## 5. 设计哲学（源码规范 §18）

源码规范最后一节列了 9 个设计模式：

| 模式 | 体现 | 对我们 |
|------|------|--------|
| **数据驱动代码** | 2000+ API 定义在 JSON，通用循环注册 | 借鉴：feishu-bot 的 IM 消息类型可以用 JSON Schema 驱动解析 |
| **组合优于继承** | Shortcut 结构体组合 Flag + DryRun + Validate + Execute | 借鉴：pi 扩展的 `pi-coding-standards` 提到相同原则 |
| **接口即契约** | `extension/credential.Provider` 等 | 借鉴：feishu-bot 的 `AgentAdapter` 也是同样思路 |
| **错误即值** | `ExitError` 结构体传递，无 try/catch | 借鉴：feishu-bot 错误应该结构化，不是 `throw new Error()` |
| **约定优于配置** | Shortcut 字段命名约定、JSON 信封格式 | 借鉴：ND-SPC 的 frontmatter 也是约定 |
| **薄层封装** | APIClient 是 Lark SDK 薄包装 | 借鉴：feishu-bot 不要在 lark-sdk 上做太多二次封装 |
| **显式身份** | `--as user` / `--as bot` | 借鉴：lark-channel-bridge 已经做了 `setBotIdentity` |
| **守护进程模式** | 事件系统 fork 子进程 + IPC | 借鉴：feishu-bot event 接收用守护进程 + Unix socket |
| **平台适配层** | 14 个平台门控文件 | 借鉴：lark-channel-bridge 已有 ServiceAdapter 三平台实现 |

**特别值得注意的是 §18.3 与 MCP 的对比**：

| | 标准 MCP | lark-cli 方案 |
|---|---|---|
| 工具发现 | 运行时 MCP 协议协商 | `lark-cli --help` / `lark-cli schema` |
| 工具描述 | MCP JSON Schema | `meta_data.json` 内嵌 |
| 调用方式 | JSON-RPC over stdio/HTTP | CLI 命令行参数 |
| 认证 | 每个 Server 各自处理 | 统一 OAuth + app_secret |
| 输出格式 | 自由定义 | 统一 `{"ok": bool}` 信封 |
| 调用者 | MCP 客户端 (如 Claude Desktop) | Shell / AI Agent 直接执行 |

**洞见**：lark-cli 选了**"不是 MCP"**——用 shell 而非 JSON-RPC。理由是**统一信封 + 统一认证 + 无需协议协商**。但**代价是 agent 看不到结构化工具列表**（只能 `--help`）。

**对比我们**：enterprise-mvp 的 feishu-bot 是一个"channel"，agent 看不到它的存在。这跟 lark-cli 不一样——lark-cli 是给 agent 调用的工具，feishu-bot 是接 agent 的入口。**两者可以互补**：feishu-bot 内部可以同时跑一个 lark-cli 子进程（agent 通过 bot 发命令 → bot 调 lark-cli → 调飞书 API）。

## 6. 质量场景（arc42 §10）

6 个 QA 场景是**架构验收的最高优先级**：

| ID | 场景 | 验收 |
|----|------|------|
| QA1 | AI Agent 调 `lark-cli im +messages-send` 并解析结果 | stdout 是合法 JSON，stderr 是 JSON 错误或为空 |
| QA2 | 新飞书 API 上线 | 无需改 Go 代码，只需更新 meta_data.json |
| QA3 | 开发者新增一个快捷键 | 添加 1 个 .go 文件 + 1 行注册，复制粘贴已有模式 |
| QA4 | 添加新平台 (如 FreeBSD) | 实现对应平台门控文件 |
| QA5 | 慢网络下调用 API | RetryTransport 自动重试 5xx，指数退避 |
| QA6 | 恶意 AI Agent 传 `../../etc/passwd` | SafeInputPath 拒绝，返回 ValidationError |

**对比 enterprise-mvp**：我们没有写过 QA 场景。这是**最值得抄的实践**——把"什么叫做好"显式写成可验收的句子。

**建议给 enterprise-mvp 写的 QA 场景**：
- QA1: 用户在飞书发消息，feishu-bot 在 1s 内启动 agent run
- QA2: 新增一个 Claude Code 工具调用类型，feishu-bot 无需改 .ts 即可正确转换
- QA3: 用户同时发 3 条消息，bot 按正确顺序处理（ActiveRuns 锁住）
- QA4: agent 输出超过 8000 字符时，bot 正确分片（card 长度限制）
- QA5: 用户发送 `../etc/passwd` 路径作为附件，bot 拒绝（attachment policy）

## 7. 立刻可借鉴的 10 件事

按收益 / 成本排序：

| # | 借鉴 | 收益 | 成本 | 优先级 |
|---|------|------|------|--------|
| 1 | **feishu-bot 错误响应结构化**（抄 `ExitError` 格式） | 高 | 低 | P0 |
| 2 | **写 enterprise-mvp 自己的 ADR 文档** | 中 | 低 | P0 |
| 3 | **写 feishu-bot FMEA**（找 RPN 最高的 3 个故障） | 中 | 中 | P1 |
| 4 | **写 feishu-bot SOP / 事件响应手册** | 中 | 中 | P1 |
| 5 | **给 feishu-bot 写 6 个 QA 场景** | 高 | 低 | P1 |
| 6 | **借鉴 SKILL.md 格式做 lark-channel-bridge 的 `--help` skill** | 中 | 中 | P2 |
| 7 | **写一份 `pi-cognitive-skills/` 借鉴 LJG** | 高 | 高 | P3 |
| 8 | **skill-template 模板化 ND-SPC** | 中 | 中 | P2 |
| 9 | **引入 lark-cli 作为 feishu-bot 的可选后端** | 高 | 高 | P3（先 POC） |
| 10 | **sidecar 凭证隔离方案**（分阶段） | 高 | 高 | P3（长期） |

## 8. 与已有笔记的互补

| 笔记 | 重点 |
|------|------|
| `RESEARCH-NOTES.md` | lark-channel-bridge 全栈分析（98 .ts, 19.6K LOC） |
| `RESEARCH-NOTES-lark-cli.md` | lark-cli 源码架构（972 .go, 211K LOC） |
| **本笔记** | lark-cli 的 SKILL 体系 + 文档架构 + 设计哲学 |

**一句话总结 lark-cli 给我最大的方法论冲击**：

> **"代码只是 substrate，技能与文档是给 AI Agent 读的合约。"**

lark-cli 不是在"做 CLI"，是在"做一份 AI 友好的产品"。我们 enterprise-mvp 也应该这样想——**不是"做个飞书 bot"，是"做一份 AI 友好的飞书接入产品"**。
