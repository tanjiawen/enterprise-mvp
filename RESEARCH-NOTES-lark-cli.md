# lark-cli 深度研究笔记

> 研究对象：`/Volumes/开发/Infrastructure/references/lark-cli`（飞书官方 CLI，Go 实现）
> 仓库：lark-cli, module `github.com/larksuite/cli`
> 本地路径：`/Volumes/开发/Infrastructure/references/lark-cli`
> 研究日期：2026-06-03
> 前置阅读：见 `RESEARCH-NOTES.md`（lark-channel-bridge 笔记）

## 1. 一句话定位

**为 AI Agent 原生设计**的飞书/Lark 命令行工具。自我宣传："lark-cli pairs with AI agent skills (Claude Code, etc.) that teach the agent Lark API patterns, best practices, and workflows."

与 lark-channel-bridge 是**完全正交**的两个项目：lark-cli 是给 agent 用的工具（agent 调它），lark-channel-bridge 是把消息接进 agent 的桥（人/IM 调它）。两者通过 `openclaw.json` 配置文件（`binding/`）耦合——bridge 写，cli 读。

## 2. 量化指标

| 指标 | 数值 |
|---|---|
| `.go` 文件 | **972** |
| `.go` 总行数 | **210,777** |
| `.md`（含 SKILL.md 31 + docs + 7 份深度分析） | 60+ |
| 业务域 | **17**（im, calendar, contact, mail, doc, sheet, drive, base, wiki, task, okr, vc, event, approval, attendance, whiteboard, slides） |
| 命令 | **200+**（含 API 透传 + shortcut） |
| AI Agent Skills | **24**（含 lark-skill-maker 让 agent 自己造 skill） |
| 平台支持 | macOS / Linux / Windows（cross-compile via Makefile） |
| Go 版本 | 1.23+ |
| 核心依赖 | cobra, charmbracelet/huh, lark-sdk-go/v3, go-keyring, go-qrcode |

最大单文件量级在 1000-2000 行（命令注册表 + 各业务域 shortcut）。lark-cli 明显是"Go 工业级"——典型 `internal/` 隔离 + `extension/` 插件点 + `cmd/` 入口 + `sidecar/` 子进程协议 + `skill-template/` 模板化产物。

## 3. 顶层目录结构

```
lark-cli/
├── main.go                  # 默认入口（环境变量 credential）
├── main_authsidecar.go      # //go:build authsidecar  入口（含 sidecar 凭证隔离）
├── main_noauthsidecar.go    # //go:build !authsidecar  入口（fail-closed 守门）
├── cmd/                     # cobra 命令树 + BootstrapInvocationContext
├── internal/                # 内部实现（不可被外部 import）
│   ├── ljg/                 # "Lark Judgement Guide"  认知技能引擎
│   │   ├── engine.go        # ResolveInput（--file > --url > args > stdin）
│   │   ├── llm.go           # 内置 LLM 客户端（默认 Kimi/Moonshot）
│   │   ├── skills/          # 13 个认知技能实现（think/learn/rank/arch/...）
│   │   └── types.go         # SkillMode / InputMode / OutputFormat 三组枚举
│   ├── binding/             # openclaw.json 读侧（feishu channel + secret 解析）
│   ├── credential/          # 运行时账户（Account + Token 镜像 core.CliConfig）
│   ├── cmdutil/factory.go   # Factory 模式（identity + credential + config 装配）
│   ├── client/              # APIClient：DoSDKRequest / DoStream
│   ├── core/                # 多 profile 配置（CliConfig + IdentitySupport）
│   ├── vfs/                 # 文件系统抽象（测试时可 mock）
│   └── output/              # ExitError + 结构化错误信封
├── extension/               # 插件点（外部可实现的接口）
│   ├── credential/          # Provider 注册表 + 优先级排序
│   │   ├── env/             # 环境变量 provider（默认）
│   │   └── sidecar/         //go:build authsidecar  隔离模式 provider
│   ├── transport/sidecar/   //go:build authsidecar  HTTP 拦截器（sign + 转发）
│   ├── contentsafety/       # 内容安全（可插拔）
│   └── fileio/              # 文件 IO 抽象
├── shortcuts/               # 各业务域的高阶 recipe（`+chat-create` 等）
├── pipelines/               # 多步组合（pipeline 模式）
├── events/                  # 事件订阅
├── sidecar/                 # sidecar 协议（HMAC 签名 + 漂移窗口）
├── skills/                  # 24 个 AI Agent Skills（Markdown）
│   ├── lark-shared/         # 跨域共享知识（auth/identity/permission/safety）
│   ├── lark-im/             # IM 域（11 个 shortcut）
│   ├── lark-doc/            # 文档域
│   └── lark-skill-maker/    # 让 agent 自己造 skill 的元 skill
├── skill-template/          # Mustache 风格的 skill 模板 + domains/
├── docs/                    # 架构 + API 文档
└── tests/                   # 单元/集成/契约测试
```

## 4. 三大核心设计

### 4.1 Build-tag 控制安全姿态（最值得借鉴的设计）

```go
// main_authsidecar.go
//go:build authsidecar

import (
    _ "github.com/larksuite/cli/extension/credential/sidecar"
    _ "github.com/larksuite/cli/extension/transport/sidecar"
)
```

```go
// main_noauthsidecar.go
//go:build !authsidecar
// 当 LARKSUITE_CLI_AUTH_PROXY 被设置但二进制未带 authsidecar tag，强制退出
// "loud startup error, not a mysterious token leak on the first API call"
```

**关键洞见**：
- 安全姿态是**构建时**决定的，不是运行时的 flag
- 同一个源树可以产出"无 sidecar 的普通版本"和"有 sidecar 隔离的高安全版本"
- 普通版如果在 sandbox 中被设置了 `LARKSUITE_CLI_AUTH_PROXY` 环境变量，**直接拒绝启动**——这是 fail-closed 设计
- 这把"凭证隔离"从配置问题提升到**二进制身份**问题

**对比 enterprise-mvp**：我们的 feishu-bot 也需要面对凭证隔离问题（飞书 app secret 不能直接落在 docker 里）。可以考虑用 build tag 或 feature flag 区分"开发模式"（直连）和"生产模式"（通过 sidecar 中转）。

### 4.2 插件通过 init() 自注册 + 优先级排序

```go
// extension/credential/registry.go
var (
    mu        sync.Mutex
    providers []Provider
)

func Register(p Provider) {
    mu.Lock()
    defer mu.Unlock()
    providers = append(providers, p)
    sort.SliceStable(providers, func(i, j int) bool {
        return providerPriority(providers[i]) < providerPriority(providers[j])
    })
}

// 注册时通过 _ "package" blank import
// 优先级最低的先被咨询（sidecar=0，env=10）
```

**关键洞见**：
- 没有 Spring/Guice 容器，Go 用 blank import + `init()` + 全局注册表实现依赖注入
- Provider 优先级声明式：谁数字小谁先生效
- 启动期完成所有装配，运行时只是查表

**对比 lark-channel-bridge**：`lark-channel-bridge` 的 `agent/` 也是类似注册表模式（AgentAdapter），但用了显式 `registerAdapter()` 调用。两者风格差异：
- Go：`init()` 自注册，靠 build tag 选 provider
- TS：显式注册，类型 + DI 容器

**对比 pi-enterprise**：pi 的 extension 系统（[pi-coding-standards](pi-coding-standards.md) 提到）也是 `init()` 注册 + 优先级，是同一思路的 TS 实现。

### 4.3 LJG：双模式认知技能引擎

```go
// internal/ljg/types.go
type SkillMode string
const (
    ModeThink      SkillMode = "think"      // 追本之箭 - 纵向深钻到根因
    ModeLearn      SkillMode = "learn"      // 概念解剖
    ModeRank       SkillMode = "rank"       // 降秩引擎
    ModeArch       SkillMode = "arch"       // 架构审计
    ModeDiagnose   SkillMode = "diagnose"   // 诊脉
    ModeTDD        SkillMode = "tdd"        // 红绿循环
    ModePaper      SkillMode = "paper"      // 读论文
    ModePlain      SkillMode = "plain"      // 白话翻译
    ModeQA         SkillMode = "qa"         // 问答提取
    ModePresent    SkillMode = "present"    // 演讲铸造
    ModeCard       SkillMode = "card"       // 内容铸卡
    ModeInvest     SkillMode = "invest"     // 投资分析
    ModeRoundtable SkillMode = "roundtable" // 圆桌讨论
)

type Skill struct {
    Mode         SkillMode
    Name         string
    Description  string
    InputModes   []InputMode
    OutputFormat OutputFormat
    OutputDir    string
    Validate     func(ctx, runtime) error
    Execute      func(ctx, runtime) error
}
```

**双模式执行**（以 think 为例）：

```go
Execute: func(ctx, r) error {
    llm := ljg.DefaultLLMConfig()
    if llm.Available() {
        // Standalone mode: CLI 直接调外部 LLM
        analysis, err := llm.Chat(ctx, thinkSystemPrompt, input)
        return writeSkillOutput(r, title, body)
    }
    // Agentic mode: 把认知任务写到 .org 文件，让 Claude 来读
    body := buildThinkBodyAgentic(input)
    return writeSkillOutput(r, title, body)
}
```

**关键洞见**：
- **同一份代码，两个执行模式**：有 LLM API key 就自己跑（CLI 直连 Kimi），没有就 emit 任务文件让 agent 接手
- 这把"CLI 是工具"和"CLI 是 substrate"两个身份合二为一
- `engine.go` 的 `ResolveInput` 有优雅的 fallback 链：`--file > --url > args > stdin`，URL/文件自动走 `SyncContent` 拉内容
- 13 个 SkillMode 是**认知框架**而不是 API——"像 TDD 一样思考"和"调用日历 API"是两个层级

**对比 pi-enterprise**：
- pi 的"思考模式"目前没有这么系统的 catalogue
- 借鉴 ljg：可以定义 pi 的 `ModeExplore / ModeTDD / ModeRefactor / ModeDiagnose` 等
- 借鉴 dual-mode：pi 命令行可以自己跑简单分析（脱机），或者把复杂任务 emit 给有 LLM 的 agent

## 5. Sidecar 协议（值得研究的子模块）

```go
// sidecar/protocol.go
const ProtocolV1 = "v1"  // 协议版本，作为 canonical string 第一字段

// HTTP 头约定
const (
    HeaderProxyVersion   = "X-Lark-Proxy-Version"
    HeaderProxyTarget    = "X-Lark-Proxy-Target"
    HeaderProxyIdentity  = "X-Lark-Proxy-Identity"
    HeaderProxySignature = "X-Lark-Proxy-Signature"
    HeaderProxyTimestamp = "X-Lark-Proxy-Timestamp"
    HeaderBodySHA256     = "X-Lark-Body-SHA256"
    HeaderProxyAuthHeader = "X-Lark-Proxy-Auth-Header"
)

const MaxTimestampDrift = 60  // 60s 重放窗口
```

```go
// sidecar/hmac.go
type CanonicalRequest struct {
    Version, Method, Host, PathAndQuery, BodySHA256 string
    Timestamp, Identity, AuthHeader                 string
}

func Sign(key []byte, req CanonicalRequest) string {
    mac := hmac.New(sha256.New, key)
    mac.Write([]byte(req.canonicalString()))
    return hex.EncodeToString(mac.Sum(nil))
}
```

**设计要点**：
- 协议版本在 canonical string **第一字段**——v1/v2 不会混淆
- 60s 漂移窗口——防重放但容忍时钟漂移
- 客户端写 sentinel placeholder，sidecar 拦截并替换为真实 token
- `127.0.0.1:16384` 默认端口——loopback only，通过 DNS 别名穿透容器边界

**对比 enterprise-mvp**：我们的 feishu-bot 凭证隔离问题可以照搬这个模式。`feishu-bot` 作为客户端，发请求时把 `Authorization: sidecar-managed-uat` 写上，本地一个 sidecar 进程替换为真实 token 再转发到飞书。

## 6. AI Agent Skill 格式（lark-cli 的核心产出物）

每个 skill 是一个 `SKILL.md` + 可选 `references/` 子目录。frontmatter 严格：

```yaml
---
name: lark-im
version: 1.0.0
description: "飞书即时通讯：收发消息和管理群聊。当用户需要发消息、查看或搜索聊天记录..."
metadata:
  requires:
    bins: ["lark-cli"]
  cliHelp: "lark-cli im --help"
---
```

正文强制首句：

```markdown
**CRITICAL — 开始前 MUST 先用 Read 工具读取 [`../lark-shared/SKILL.md`](../lark-shared/SKILL.md)，其中包含认证、权限处理**
```

`lark-shared/SKILL.md` 是**跨域共享知识**——auth、identity（user/bot）、permission、safety。这是"知识分层"：基础一次学，领域 specific 的每个 skill 只学自己的部分。

**Shortcut-first 设计**：

| Shortcut | API |
|----------|-----|
| `+chat-create` | `POST /open-apis/im/v1/chats` |
| `+chat-messages-list` | `GET /open-apis/im/v1/messages` |
| `+messages-send` | `POST /open-apis/im/v1/messages` |

agent 优先用 shortcut（高阶 recipe），再 fallback 到原始 API。每个 shortcut 文档有：
- 命令示例（10+ 个常见 case）
- 参数表（Required / Limits / Description）
- **AI Usage Guidance**（"When using `--as bot`, may fail due to 232043, use two-step flow..."）

**对比 lark-channel-bridge**：
- bridge 写 `openclaw.json`（cli 读的）
- lark-cli 读 `openclaw.json` + 暴露 `lark-cli im +chat-create` 给 agent 用
- 完整闭环：profile → config file → CLI 行为 → agent 决策依据

**对比 enterprise-mvp**：
- 我们可以引入 lark-cli 作为 backend（替代直接 fetch 飞书 API）
- feishu-bot 通过 lark-cli 调飞书，好处：自动获得 17 个域的 shortcut + 24 个 skill 的 agent 友好性
- 缺点：多一层进程；CLI 启动开销（~30ms）每次命令都付

## 7. AGENTS.md 给 AI 协作者的"宪法"

> **"every error message you write will be parsed by an AI to decide its next action."**

五条铁律：
1. `RunE` 必返回 `output.Errorf` / `output.ErrWithHint`——**绝不用**裸 `fmt.Errorf`
2. stdout = 数据，stderr = 进度/警告/提示——混用会破坏管道
3. 文件 IO 走 `vfs.*` 而非 `os.*`（mockable）
4. 参数是 untrusted input——调用前 `validate.SafeInputPath`
5. 每个行为变更必带测试

这是把"代码即 API"和"代码即给 AI 读的合约"合并了。Lark-cli 不是"做个 CLI 顺带被 AI 用"，而是"为 AI 设计 CLI，作为副产品人也用得爽"。

**对比 enterprise-mvp 我们的 feishu-bot**：
- 飞书消息体里的 error message 我们怎么写的？
- 是否给 agent 暴露了"可操作"的错误码（permission_violations、challenge_url、retryable）？
- 是否区分 user/bot 身份给不同提示？

## 8. lark-cli vs lark-channel-bridge 对比

| 维度 | lark-cli | lark-channel-bridge |
|---|---|---|
| **角色** | 工具（agent 调它） | 桥（人/IM 通过它调 agent） |
| **方向** | agent → 飞书 | 飞书 → agent |
| **配置** | 读 `openclaw.json` | 写 `openclaw.json` |
| **认证** | env / keyring / sidecar | 飞书 app credentials |
| **凭证隔离** | build tag + HMAC sidecar | 不涉及 |
| **Skill 体系** | 24 个 AI Agent Skills | 没有（agent 自己带系统提示） |
| **进程模型** | 单进程，按需 spawn 子进程 | 常驻 + 多 channel + scope 锁 |
| **代码量** | 211K Go | 19.6K TS |
| **测试比** | 估计 0.6+ : 1 | 0.87 : 1 |

**两者关系 = 完整的 adapter pair**：
```
飞书 IM  ←→  lark-channel-bridge  ←→  agent (Claude/Codex)
                                            ↓ (shell)
                                       lark-cli  ←→  飞书 OpenAPI
                                            ↑
                                       openclaw.json
```

桥**写**配置（profile → binding），cli **读**配置（binding → runtime）。中间一个 JSON 文件做 anti-corruption 层。

## 9. 对 enterprise-mvp 的启示

按优先级排序：

### 9.1 立刻可借鉴（低风险，高收益）

1. **结构化错误**：feishu-bot 的错误响应照搬 lark-cli 的 `output.ExitError` 模式
   - `{ok: false, error: {type, code, message, hint, console_url}}`
   - `permission_violations` 字段列缺失 scope + console_url 直接给开发者后台链接
2. **AI Usage Guidance 模式**：在 feishu-bot 给 agent 看的 help / system prompt 里，把"什么时候用什么"明确写出
3. **stdout vs stderr 严格分离**：feishu-bot 用 `--format json` 时只输出 JSON，warning 进 stderr

### 9.2 中期可考虑（需要评估）

4. **引入 lark-cli 作为后端**：让 feishu-bot 通过 lark-cli 调飞书
   - 收益：获得 17 域 shortcut + 自动错误处理 + 凭证隔离
   - 代价：多一层进程 + npm/go 二选一
   - **建议**：先用 1-2 个简单命令（`+chat-messages-list`）做 POC，再决定
5. **build tag 控制凭证模式**：feishu-bot 构建时区分 dev（直连 env）和 prod（走 sidecar）

### 9.3 长期可能探索（方向性，不急）

6. **ljg 模式 → pi 思考模式目录**：如果 pi 未来要做"思考模式切换"，可以借鉴 13 个 SkillMode 的设计
7. **skill-template 自动生成**：像 lark-cli 用 Mustache 模板批量生成 skill 一样，给 enterprise-mvp 也做模板化（如 `feishu-card-template`、`pi-policy-template`）
8. **openclaw.json 作为协议**：如果 lark-channel-bridge + lark-cli 双向流通已经够用，我们企业版可以考虑也 publish 一份 openclaw 子集，做自己的 binding schema

### 9.4 不必借鉴（成本不抵收益）

- Go 的 build tag 模式（TS 生态用 feature flag + env 更顺）
- 24 个 skill 的广度（我们用不上那么多域）
- sidecar HMAC 协议（除非真的要解决凭证隔离，否则过度设计）

## 10. 三个悬而未决的战略问题（同步给用户）

回顾之前的对话，关于"bridge ↔ pi 集成"还有 3 个未决议题。lark-cli 的研究给了一些新角度：

### Q1：会话语义怎么对齐？
- lark-cli's ljg 用 `RuntimeContext { Ctx, Mode, Input, InputType, OutputDir, Out, ErrOut, Title, Source, Flags, Factory }` 传 13 个 Skill 共享
- lark-channel-bridge 用 `reduce(state, evt) → state` 纯 reducer
- 借鉴：pi agent run 时的 context，可以用**immutable 快照 + event 流**两层——snapshot 给一次性 use，event 给订阅

### Q2：派的"灵魂"归谁管？
- lark-cli's `bridge-system-prompt.ts`（在 lark-channel-bridge）作为运行时注入的系统提示
- 借鉴：pi 的 system prompt 可以分成"框架灵魂"（pi 写）+ "channel 注入"（bridge 写）两层，runtime 时按规则拼接，避免互相覆盖

### Q3：bridge 当模板会不会 over-fit？
- lark-channel-bridge 大量使用了"飞书 specific"的语义（消息 ID 格式、卡片协议、@提及语义）
- 借鉴 lark-cli 的 `binding/` 设计：把"通道特定"的解析隔离到 `binding/`，核心 agent 协议保持 channel-agnostic
- 风险：过早抽象成本 > 复用收益；建议先**做第三个 channel**（slack/discord）时再抽，不要预判

## 11. 待办（如果继续深入）

- [ ] 读 lark-cli 的 `internal/client/client.go`——SDK 怎么包装的
- [ ] 读 `shortcuts/common/runner.go`——shortcut pipeline 怎么工作
- [ ] 读一个完整的 ljg skill 实现（如 tdd.go）——单 skill 的完整生命周期
- [ ] 读 `internal/vfs/`——mock 文件系统的具体做法
- [ ] 跑 `make build` + `make test`——感受 build / test cycle
- [ ] 对比 lark-channel-bridge 的 `lark-cli/profile-projection.ts` 与 lark-cli 的 `binding/`——看 JSON schema 是否对得上
