# lark-cli 专项研究：2.0 愿景 + 运维体系 + 质量文档

> 研究对象：`/Volumes/开发/Infrastructure/references/lark-cli/docs`（22 份正式文档）
> 配套阅读：`RESEARCH-NOTES-lark-cli.md`（源码）+ `RESEARCH-NOTES-lark-cli-skills.md`（技能与设计哲学）
> 研究日期：2026-06-03

## 0. 资源盘点（22 份 docs/）

| 类别 | 文件 | 关键 |
|------|------|------|
| 元 | 00-文档索引与维护规范.md | 文档的文档 |
| 产品 | 01-PRD / 02-用户故事 | — |
| 质量 | 03-非功能需求 / 15-ADR / 21-鲁棒性 | 之前已部分读 |
| 接口 | 05-CLI输出契约 / 06-事件协议 / 07-错误码目录 | **07 含 AgentHint schema** |
| 架构 | 飞书CLI-arc42 / 源码规范分析 | 之前已读 |
| 安全 | 08-威胁模型 | 之前已读 |
| 性能 | 09-性能预算 / 10-测试策略矩阵 | — |
| 工程 | 11-兼容性 / 12-可观测性 / 13-升级回滚 / 14-CICD / 16-入职 | — |
| 可靠性 | 18-FMEA / 19-SOP / 20-RCA | **48 故障模式 + 18 SOP + 复盘流程** |
| 愿景 | **23-lark-cli-2.0-分析与愿景.md (85K)** | **本次最重要的发现** |

## 1. 23-lark-cli-2.0：CLI 从"执行者"升级为"问题解决者"

> 这是整个研究里**信息密度最高**的文档（85K，1942 行），也是 lark-cli 团队对自己 1.0 的反思 + 2.0 的方向规划。

### 1.1 核心论断：1.0 的天花板是数学性的

```
1.0 的角色：AI Agent 操作飞书的执行器
  AI（编排）→ CLI（执行）→ 飞书 API

问题：AI 不擅长执行多步骤的确定性流程。
```

**数学证明**（每个步骤 95% 准确率，已是乐观估计）：

| 步骤数 | 整体成功率 |
|--------|----------|
| 3 步 | 85.7% |
| 5 步 | 77.4% |
| 10 步 | 59.9% |

**关键洞察**：

> "可靠性的上限不是 CLI 的执行能力，而是 AI 编排的概率衰减。"
> "AI 是概率机器，编排需要确定性。"

### 1.2 1.0 的三大失败模式

| 失败模式 | 表现 | 根因 |
|----------|------|------|
| **参数猜测** | AI 不知道字段名（`team` vs `dept` vs `department_name`），猜错 → 重试 → 再猜 | AI 没有持久化的资源 ID 知识 |
| **状态管理** | AI 步骤 6 又回到步骤 2 处理的项目 A | AI 没有"我做到哪了"的内部指针 |
| **错误恢复** | 步骤 11 限流，AI 今天重试明天跳过 | AI 每次选择不一致，无预定义错误策略 |

### 1.3 2.0 的核心定位变化

```
1.0: AI 编排 + CLI 执行
2.0: AI 表达意图 + CLI 编排 + CLI 执行
```

**CLI 2.0 = "AI 意图编译器"**（这是文档里最核心的比喻）

```
高级语言（Intent）    编译器（CLI 2.0）       机器码（管道步骤）
────────────────    ────────────────        ─────────────────
"处理异常考勤"       ↓ 意图解析              1. query(attendance)
                    ↓ 变量替换              2. if count>0 → approval.create
                    ↓ 校验                  3. send_message(hr)
                    ↓ 编译为确定性步骤       4. update_status
```

### 1.4 2.0 的 4 个新能力模块

| 模块 | 功能 | 实现复杂度 |
|------|------|----------|
| **意图解析器** | 把 AI 自然语言意图 → 结构化管道定义（YAML） | 中（需要 AI 协作） |
| **管道执行引擎** | 步骤状态机（PENDING→READY→RUNNING→SUCCEED/FAILED）+ 重试 + 回滚 + 超时 | 高（核心） |
| **上下文管理系统** | 资源 ID 自动缓存（AI 写 name，CLI 填 id） | 低（文件 + 命令拦截） |
| **可观测性输出** | 流式事件 + 完整执行报告（非单条命令结果） | 中 |

### 1.5 管道定义格式（YAML Schema）

```yaml
id: "attendance-review"
name: "异常考勤处理"
version: "1.0"

params:
  date: { type: string, default: "today" }
  department: { type: string, required: false }

steps:
  - id: "query-abnormal"
    action: "base.record.query"
    params:
      table: "attendance"
      filter: "status == 'abnormal' && date == {{params.date}}"
    timeout: "30s"
    retry: { max_attempts: 3, backoff: "exponential" }
    output: "abnormal_records"

  - id: "check-result"
    action: "condition"
    params: { if: "{{steps.query-abnormal.output.count > 0}}" }
    then:
      - id: "create-approval"
        action: "approval.create"
        params:
          template_id: "attendance-review"
          form_data: "{{steps.query-abnormal.output}}"
    else:
      - id: "notify-clean"
        action: "im.send"
        params: { channel: "hr-team", text: "今日无异常考勤" }
```

**变量替换语法**：`{{params.x}}` / `{{steps.X.output.Y}}` / `{{context.user_id}}` / `{{literal:today}}`

### 1.6 关键安全机制：执行前"预览 → 确认"

```
AI → 生成管道定义 → CLI 校验语法
                    ↓
                  CLI 生成"人类可读的执行计划"
                    ↓
                  AI 确认 → CLI 开始确定性执行
                  AI 拒绝 → AI 修改管道定义 → 重新校验
```

**价值**：
- 错误在发生前被捕获（成本 = 0）
- 双视角验证：代码视角（AI 写时）vs 用户视角（看预览时）
- 建立信任循环

### 1.7 洋葱模型：2.0 不是替代 1.0

```
                         ┌───────────┐
                         │ AI Agent  │  ← 表达意图
                         └─────┬─────┘
                               │
                    ┌──────────▼──────────┐
                    │  2.0 协作层         │  ← 意图解析 / 管道引擎 / 上下文
                    │  (不可独立运行)      │
                    └──────────┬──────────┘
                               │
                    ┌──────────▼──────────┐
                    │  1.0 执行层         │  ← Shortcuts / API / Raw
                    │  (可独立运行)        │
                    └──────────┬──────────┘
                               │
                    ┌──────────▼──────────┐
                    │  飞书 API           │
                    └─────────────────────┘
```

**关键洞察**：

> "2.0 是在 1.0 外面包了一层 AI 协作层，不是替代。"
> "1.0 的 2500+ API 命令在 2.0 中变成 2500+ 可用的动作单元，不需要任何修改。"

### 1.8 切入路径（5 步走）

| 步 | 内容 | 工作量 | 验证 |
|---|------|--------|------|
| 1 | 管道引擎 MVP（YAML schema + 顺序执行 + 条件分支 + 变量替换） | 1 人 × 2-3 周 | AI 能稳定生成 80%+ 正确管道 |
| 2 | 上下文系统（资源 ID 缓存 + 模板填充） | 1 人 × 1 周 | 参数自动填充准确率 |
| 3 | listen 模式（飞书机器人 + CLI 轮询） | 1 人 × 2 周 | 用户真的用手机触发 |
| 4 | 健壮性迭代（重试、回滚、幂等性、错误分类） | — | 生产可用 |
| 5 | 扩展（管道模板市场、多用户、跨系统） | — | 生态 |

**核心原则**：

> "管道引擎比第 2501 个 API 重要 100 倍。"
> "API 覆盖率是量变，管道引擎是质变。"

### 1.9 三个假设需要原型验证

1. AI 能否生成结构化管道定义？生成质量是否可接受？
2. CLI 的管道引擎能否覆盖 80% 的多步骤飞书操作场景？
3. 用户是否真的会通过飞书机器人触发 CLI？

**最关键测试**：

```
测试：让 Claude 生成并执行 4 步管道，处理"处理今天的异常考勤"
通过标准：
  - Claude 能正确生成符合 schema 的管道定义
  - 生成的管道定义能通过 CLI 的完整性校验
  - CLI 能解析变量引用 {{steps.X.output.Y}}
  - CLI 能执行条件分支（then/else）
  - 执行完成后输出包含每步耗时、状态、输出摘要的报告
```

### 1.10 竞争定位

> "如果飞书先推出 CLI 2.0（管道引擎），将获得 12-18 个月的先发优势。"

- **管道资产积累**：用户在 CLI 上建立 50+ 自动化管道，迁移成本数周到数月
- **AI Agent 生态优先适配**：AI 工具优先适配有管道引擎的平台
- **三重门槛**：钉钉/企微要追赶需造 CLI + 管道引擎 + AI 适配

**对比 MCP**：

| | 标准 MCP | lark-cli 2.0 方案 |
|---|---|---|
| 工具发现 | 运行时 JSON-RPC 协商 | 管道定义 schema + 模板 |
| 错误处理 | 自由定义 | 预定义错误分类（Retryable / Fatal / Business） |
| 状态管理 | 服务端维护 | 管道引擎内置（步骤状态机） |
| 上下文 | 无 | 自动资源 ID 缓存 |

**风险**：如果飞书不做，钉钉通过 MCP Server + 管道引擎切入，会把"确定性执行层的定义权让给竞争对手"。

### 1.11 对我们 enterprise-mvp / pi 的启示

| 借鉴 | 我们能怎么用 |
|------|------------|
| **"AI 编排的概率衰减"数学论证** | 写进 pi-coding-standards，作为"不要让 AI 做编排"的根本原因 |
| **管道定义格式（YAML schema）** | pi-think / pi-rank 等 cognitive skill 可以借鉴"步骤状态机 + 变量替换"模式 |
| **"预览 → 确认"安全机制** | feishu-bot 的高风险操作（发消息、改权限）必须先发预览给用户 |
| **洋葱模型** | 验证我们 enterprise-mvp 的"core / bridge / adapter"分层与 1.0/2.0 分层同构 |
| **5 步切入路径** | 任何"agent 做编排"的项目都可以用这个路径——先 MVP，再扩展 |

## 2. 18-FMEA：48 个故障模式 + RPN 排名

> 8 大模块（认证、API 客户端、事件总线、Sidecar、输出、快捷键、密钥链、配置）逐个列出故障，给出 RPN（风险优先级数 = 严重度 S × 发生率 O × 检测度 D）。

### 2.1 故障模式样例（TOP 16 RPN 排名）

| 排名 | ID | 故障 | 模块 | S | O | D | RPN |
|------|----|----|------|---|---|---|-----|
| 1 | AUTH-07 | deferred error 静默丢失 | 认证 | 8 | 6 | 7 | 336 |
| 1 | EVNT-02 | WebSocket 断连后重新订阅状态丢失 | 事件 | 7 | 6 | 8 | 336 |
| 1 | CFG-02 | meta_data.json 版本不一致 | 配置 | 7 | 6 | 8 | 336 |
| 4 | EVNT-04 | Hub 缓冲满导致背压 + 数据丢失 | 事件 | 8 | 5 | 8 | 320 |
| 5 | AUTH-04 | OAuth 流程取消后状态残留 | 认证 | 6 | 6 | 8 | 288 |
| 5 | CLNT-04 | pagination has_more 类型断言失败 | API 客户端 | 8 | 6 | 6 | 288 |
| 7 | SHOR-02 | 多步骤操作部分失败无回滚 | 快捷键 | 8 | 5 | 7 | 280 |
| 8 | EVNT-03 | Hub Publish 与 Conn.Close 竞态 | 事件 | 9 | 4 | 7 | 252 |
| 8 | CFG-03 | 并发写入 config.json 导致冲突 | 配置 | 9 | 4 | 7 | 252 |
| 10 | AUTH-03 | app_secret 过期但无告警 | 认证 | 7 | 5 | 7 | 245 |
| 10 | CLNT-07 | 流式响应 body 泄漏 | API 客户端 | 7 | 5 | 7 | 245 |
| 12 | OUT-06 | ExitCode 被 cobra 覆盖 | 输出 | 8 | 6 | 5 | 240 |
| 12 | KEYC-01 | macOS 密钥链服务不可用 | 密钥链 | 8 | 6 | 5 | 240 |
| 14 | CLNT-02 | SDK 断言 panic 导致进程退出 | API 客户端 | 9 | 3 | 8 | 216 |
| 15 | SHOR-04 | 大文件上传中断无断点续传 | 快捷键 | 7 | 6 | 5 | 210 |
| 16 | EVNT-01 | 守护进程 fork 后 socket 文件竞争 | 事件 | 8 | 5 | 5 | 200 |

### 2.2 FMEA 模板（可借鉴）

每个故障模式 7 个字段：

```markdown
| 字段 | 说明 |
|------|------|
| ID | 模块前缀 + 序号（AUTH-01, EVNT-02, ...） |
| 故障模式 | 一句话症状 |
| 故障原因 | 根本原因（精确到代码模式） |
| 本地效应 | 单个进程内的影响 |
| 系统效应 | 对用户/调用方的最终影响 |
| S × O × D | 严重度 × 发生率 × 检测度（1-10） |
| RPN | 优先级数 = S × O × D |
```

**关键洞察**：

> "每个故障都给出**精确到文件的根因**（如 `internal/event/bus/hub.go` 的 `Conn.shutdown` 注释说 NOT closed 但实际 close 了 channel）"

### 2.3 对我们的启示

| 借鉴 | 我们的做法 |
|------|----------|
| **8 大模块的 FMEA** | feishu-bot 可以写一份 6 模块的 FMEA（message loop / active runs / process pool / adapter / policy / card render），找出 RPN 最高的 3 个 |
| **TOP 16 排名** | 任何一个真实系统的 FMEA，TOP 5-10 故障都集中在 2-3 个模块——这告诉你**重点投入哪里** |
| **检测度 D 评分** | 这给我们一个"哪些故障的告警缺失"的清单——可以反推监控盲点 |
| **"deferred error 静默丢失"= 336 RPN** | 这正是 lark-channel-bridge 的 `active-runs.ts` 用 `Promise.allSettled` 处理的原因——避免静默错误 |

## 3. 19-SOP：18 个操作程序 + 决策树

> 18 个 SOP 覆盖 5 类场景：日常运维（5）、事件系统（4）、Sidecar（2）、升级恢复（4）、安全审计（3）。

### 3.1 故障处理决策树（**最值得借鉴的结构**）

```
用户报告 lark-cli 异常
    │
    ├── 无法登录/认证失败 ──────────→ SOP-001
    │
    ├── 命令执行失败
    │     ├── 退出码 3 ──────────→ SOP-001 / SOP-003
    │     ├── 退出码 4 ──────────→ SOP-002 (网络)
    │     ├── 退出码 1 ──────────→ SOP-002 (API)
    │     ├── 退出码 2 ──────────→ SOP-002 (参数)
    │     ├── 退出码 6 ──────────→ SOP-017
    │     └── 退出码 10 ─────────→ 确认后重试
    │
    ├── 事件推送异常
    │     ├── 收不到事件 ────────→ SOP-006 / SOP-008
    │     ├── 守护进程崩溃 ──────→ SOP-007
    │     └── 需要变更订阅 ──────→ SOP-009
    │
    └── ...
```

**每个退出码精确映射到一个 SOP**。这就是"用户报修 → SRE 行动"的标准化。

### 3.2 SOP 模板（每个 SOP 都有）

| 字段 | 内容 |
|------|------|
| **SOP-ID** | 唯一标识 |
| **标题** | 一句话名字 |
| **触发条件** | 什么时候用这个 SOP |
| **前置条件** | 跑这个 SOP 需要什么 |
| **Step 1..N** | 每步具体命令 |
| **预期输出** | 每步应该看到什么 |
| **异常分支** | 失败了下一步去哪 |

### 3.3 SOP-001 样例（用户登录故障诊断）

```
Step 1: 检查网络连通性
  curl -s -o /dev/null -w "%{http_code}" https://open.feishu.cn/...
  预期: 200

Step 2: 运行诊断命令
  lark-cli doctor
  看 [FAIL] 行

Step 3: 验证应用凭证
  cat ~/.lark-cli/config.json
  检查 app_id, app_secret

Step 4: 测试手动获取 Token
  curl -s -X POST https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal ...
  返回 code: 0 → 凭证有效
  返回 code: 99991664 → app_secret 错误
  返回 code: 99991663 → 应用被禁用

Step 5: 检查密钥链
  macOS: security find-generic-password -a "$(whoami)" -s "lark-cli"
  ...

Step 6: 强制重新登录
  ...
```

**每步都有"预期输出"，没预期就报修错步骤**——这是 SOP 可执行性的核心。

### 3.4 对我们的启示

| 借鉴 | 我们的做法 |
|------|----------|
| **决策树 + 退出码映射** | feishu-bot 至少有 4 类错误（auth/run/policy/card），可以建立 "症状 → SOP" 索引 |
| **每步预期输出** | 写 `feishu-bot/SOP-001-消息发不出去.md`，每条命令后附"你应该看到 X，否则看 SOP-002" |
| **5 类场景** | 我们的 SOP 也可以分：日常（启动/停止/日志）、事件（消息卡住/agent 卡死）、Sidecar（凭证轮换）、升级（VERSION bump 失败）、安全（凭证过期） |

## 4. 07-错误码目录：**AgentHint schema**（最直接的借鉴）

> 这是一份**为 AI Agent 设计的错误响应 schema**。每个错误都带 `agent_hint` 字段，告诉 agent 下一步该做什么。

### 4.1 AgentHint Schema

```typescript
interface AgentHint {
  recoverable: boolean;  // 此错误是否可自动恢复
  action: "retry" | "modify_params" | "reauthenticate" | "confirm"
        | "check_permissions" | "wait_and_retry" | "abort";
  retry_command?: string;  // 重试命令模板，{{var}} 为占位符
  param_suggestions?: Record<string, string>;  // 参数调整建议
  wait_ms?: number;  // 重试等待时间
}
```

### 4.2 错误类型到 AgentHint 映射（**完整对照表**）

| 错误 | recoverable | action | retry_command |
|------|-------------|--------|---------------|
| 99991663 (Token 过期) | true | retry | `{{original_command}}` |
| 99991665 (无权限) | false | check_permissions | — |
| 429 (限流) | true | wait_and_retry (wait_ms: Retry-After) | `{{original_command}}` |
| 230001 (群不存在) | false | modify_params | `lark im list --group_id={{correct_group_id}}` |
| 通用 code != 0 | false | abort | — |
| ErrValidation (参数缺失) | false | modify_params | `lark {{command}} --{{param}}={{value}}` |
| ErrAuth (无凭证) | false | reauthenticate | `lark auth login` |
| ErrAuth (刷新失败) | false | reauthenticate | `lark auth login --force` |
| ErrNetwork (超时) | true | retry | `{{original_command}}` |
| ErrNetwork (DNS 失败) | false | abort | — |
| ErrContentSafety | false | modify_params | 修改内容后重试 |
| ErrConfirmationRequired | true | confirm | `{{original_command}} --confirm` |

### 4.3 AI Agent 恢复伪代码

```
function handleError(err):
    hint = err.agent_hint
    if not hint.recoverable:
        print(err.message)
        exit(err.code)
    switch hint.action:
        case "retry":
            exec(hint.retry_command)
        case "wait_and_retry":
            sleep(hint.wait_ms)
            exec(hint.retry_command)
        case "modify_params":
            adjusted_cmd = apply_suggestions(hint.retry_command, hint.param_suggestions)
            prompt_user(adjusted_cmd)  // 需用户确认
            exec(adjusted_cmd)
        case "reauthenticate":
            exec(hint.retry_command)   // 触发登录
            exec(original_command)     // 登录后重试
        case "confirm":
            if prompt_user("确认执行高危操作?"):
                exec(original_command + " --confirm")
        case "abort":
            print(err.message)
            exit(err.code)
```

### 4.4 对我们的启示（**这是 P0 借鉴**）

**feishu-bot 应该立刻实现 AgentHint**：

```typescript
// 飞书消息错误响应 v2
{
  ok: false,
  error: {
    type: "permission_denied",
    code: 99991679,
    message: "User not authorized: required scope im:message",
    hint: "run `lark-cli auth login --scope \"im:message\"` in background"
  },
  // 新增
  agent_hint: {
    recoverable: false,
    action: "check_permissions",
    retry_command: "lark-cli auth login --scope \"im:message\""
  }
}
```

**lark-channel-bridge 的 reduce(state, evt) 已经支持在 error 事件上附加 agent_hint**。这是**最低成本、最高收益**的改进——把现在散落的"用户看不懂的错误"变成"agent 看得懂的恢复指令"。

## 5. 12-可观测性：结构化日志 + Metrics

### 5.1 核心 Metrics（OpenMetrics 格式）

```
# API 调用
lark_cli_api_calls_total{method, path, status_code, identity, component}
lark_cli_api_duration_ms{method, path, identity}  # Histogram: 5,10,25,50,100,250,500,1000,2500,5000

# Token 刷新
lark_cli_token_refresh_total{identity, result}
lark_cli_token_refresh_duration_ms{identity}

# 事件处理
lark_cli_events_published_total{event_type}
lark_cli_events_dropped_total{event_type, reason}
lark_cli_events_queue_depth{event_type}
lark_cli_events_processing_duration_ms{event_type}

# 命令执行
lark_cli_command_duration_ms{command, identity}
lark_cli_command_total{command, result}

# 守护进程
lark_cli_daemon_uptime_seconds{pid}
lark_cli_daemon_restarts_total
lark_cli_daemon_connections_active
lark_cli_daemon_memory_bytes
lark_cli_daemon_goroutines
```

### 5.2 组件日志事件分类

| 组件 | 事件 | 用途 |
|------|------|------|
| auth | login, logout, refresh | 认证全链路 |
| API | call, response, retry, timeout | API 调用 |
| event | publish, deliver, ack, drop | 事件总线 |
| credential | resolve, fetch, store | 凭证 |
| security | scan, block, alert | 安全 |

### 5.3 对我们的启示

**feishu-bot 应该有 5 个核心 metrics**：

```
feishubot_messages_received_total{chat_type, has_mention}
feishubot_agent_runs_total{adapter, status}
feishubot_agent_run_duration_ms{adapter}
feishubot_card_renders_total{template, status}
feishubot_errors_total{component, error_type, recoverable}
```

不需要立刻做完整 Metrics 体系，但**至少** 3 个应该有：
- messages_received（流量基线）
- agent_runs_total（功能使用）
- errors_total（健康度）

## 6. 10-测试策略：测试金字塔 + 包级覆盖率

### 6.1 测试金字塔

```
              ┌──────────┐
              │   E2E    │  ~15%  (15min)
             ┌┴──────────┴┐
             │  集成测试   │  ~25%  (3min, httpmock/VFS/进程)
            ┌┴────────────┴┐
            │   单元测试    │  ~60%  (<30s, 表驱动/golden/roundTrip/竞态)
            └──────────────┘
```

| 层级 | 比例 | 频率 | 阻断发布 |
|------|------|------|---------|
| 单元 | 60% | 每次提交 | 是 |
| 集成 | 25% | 每次 PR | 是 |
| E2E | 15% | PR + 每日 | 仅 live 失败 |

**关键原则**：

> "上层发现的问题应能通过追加下层测试来覆盖回归。E2E 失败必须对应至少一个新增的集成或单元测试。"

### 6.2 6 个测试技术

| 技术 | 适用 |
|------|------|
| **roundTripFunc 适配器** | 替换 HTTP transport，模拟 API 响应 |
| **httpmock.Registry** | 完整 mock HTTP 客户端 |
| **表驱动测试** | 多 case 共享 setup |
| **Golden File** | 输出与 golden 文件对比（适合 JSON envelope） |
| **VFS 抽象测试** | 模拟文件系统（`internal/vfs`） |
| **竞态测试** | `go test -race`，检测 goroutine 竞态 |

### 6.3 对我们的启示

| 借鉴 | 我们的做法 |
|------|----------|
| **60% 单元 / 25% 集成 / 15% E2E** | enterprise-mvp/feishu-bot 当前测试比例应该核算一下 |
| **Golden File 测试** | 飞书卡片模板的输出应该有 golden file，避免视觉回归 |
| **VFS 抽象** | feishu-bot 写日志、读 config 都走 vfs，测试时可以 mock |
| **竞态测试** | `npm test -- --race` 应该纳入 CI |

**lark-channel-bridge 的 `tests/static/contracts.test.ts`**（宪法测试）正好对应这个金字塔的"集成测试"层——用 regex 扫源码强制架构约束。

## 7. 03-非功能需求：SLA + 性能预算

### 7.1 命令启动时间

| 场景 | 目标 |
|------|------|
| `lark --help` | P50 < 200ms |
| `lark --version` | P50 < 100ms |
| 首次冷启动 | P50 < 500ms |

### 7.2 API 调用延迟

| 分位 | 目标 |
|------|------|
| P50 | < 500ms |
| P90 | < 1.5s |
| P99 | < 3s |
| 超时 | 30s |

### 7.3 二进制体积

| 组件 | 体积 |
|------|------|
| Go 业务代码 | ~25 MB |
| meta_data.json | ~4.5 MB |
| 第三方依赖 | ~18 MB |
| **合计** | **~60 MB（上限 80 MB）** |

### 7.4 内存占用

| 状态 | RSS |
|------|-----|
| 空闲 | < 20 MB |
| 活跃 | < 100 MB |
| 峰值 | < 200 MB |

### 7.5 可用性

| 指标 | 目标 |
|------|------|
| TAT 刷新成功率 | > 99.9% |
| UAT 刷新成功率 | > 99.5% |
| 事件守护进程 uptime | > 99.5% / 月 |
| 事件丢失率 | < 0.01% |
| 守护进程崩溃恢复 | < 2s |

### 7.6 对我们的启示

**feishu-bot 的 SLA 应该这样写**：

| 指标 | 目标 |
|------|------|
| 消息 → agent 启动延迟 | P50 < 1s |
| 卡片渲染时间 | P50 < 200ms |
| 内存占用（空闲） | < 50 MB |
| 内存占用（agent run 中） | < 300 MB |
| 24h uptime | > 99%（每天允许 14 分钟中断） |

**lark-channel-bridge 的 process pool 已经做了并发限制**（默认 4 个并发 agent run），这就是对 P99 延迟的承诺。

## 8. 综合启示

### 8.1 5 份核心文档的关系

```
1.0 现在是什么？
  └─ 03-非功能需求 ──── SLA / 性能 / 安全
  └─ 05-CLI输出契约 ──── 接口合约
  └─ 07-错误码目录 ──── 错误响应 + AgentHint
  └─ 10-测试策略 ────── 质量保证
  └─ 12-可观测性 ────── 监控指标

1.0 哪里会坏？
  └─ 18-FMEA ─────────── 48 故障模式 + RPN

1.0 坏了怎么办？
  └─ 19-SOP ──────────── 18 个标准操作程序
  └─ 20-RCA ──────────── 5 Whys + 复盘流程

1.0 怎么演进？
  └─ 21-鲁棒性 ───────── 改进路线图
  └─ 23-2.0 愿景 ─────── 范式转变
```

### 8.2 我们 enterprise-mvp 应该补齐的文档（按 P0/P1 排序）

| 优先级 | 文档 | 内容 | 工作量 |
|--------|------|------|--------|
| **P0** | feishu-bot-错误响应-v2.md | 抄 AgentHint schema | 半天 |
| **P0** | feishu-bot-ADR.md | 写 3-5 个核心 ADR（含被拒绝方案） | 1 天 |
| **P1** | feishu-bot-FMEA.md | 6 模块 × 3-5 故障 = 18-30 个故障模式 | 2 天 |
| **P1** | feishu-bot-SOP.md | 5-8 个核心 SOP（按退出码索引） | 2 天 |
| **P1** | feishu-bot-QA-Scenarios.md | 6-8 个可验收质量场景 | 1 天 |
| **P2** | feishu-bot-测试策略.md | 60/25/15 测试金字塔 | 1 天 |
| **P2** | feishu-bot-可观测性.md | 5 个核心 metrics + 告警阈值 | 1 天 |
| **P2** | feishu-bot-SLA.md | 启动延迟 / 内存 / uptime | 半天 |
| **P3** | feishu-bot-RCA-流程.md | 5 Whys + 复盘模板 | 半天 |

### 8.3 lark-cli 给我的方法论冲击（追加）

| 之前 | 现在 |
|------|------|
| "做 CLI 工具" | "做 AI 协作的工作流编译器" |
| "覆盖率 80%" | "RPN 最高的 5 个故障模式" |
| "测试金字塔" | "E2E 失败 → 必须有对应的单元测试" |
| "错误处理" | "AgentHint + 7 种 action" |
| "可观测性" | "每个组件都有 5+ 个 metrics" |
| "可维护性" | "新增 API 零代码修改"（元数据驱动） |

**最后一句总结**：

> **"lark-cli 不在做一个 CLI 工具，在为 AI Agent 时代重新设计办公系统的接入层。"**
> **"我们 enterprise-mvp 也不该只做一个飞书 bot，应该为 AI Agent 时代重新设计飞书消息的接入层。"**
