# Agent Development Rules

> 本文件是 enterprise-mvp 项目的置顶铁律。  
> 任何 AI Agent / 人类开发者在本仓库内提交代码前都必须先通读本文件并严格遵守。

---

## §0 — 元规则：理解优先（CONTRIBUTING.md "The One Rule"）

> **你必须理解你的代码。** (You must understand your code.) — pi CONTRIBUTING.md

所有具体规则(读全文、问再删、check 跑全、类型即规范)都是这条的下游。

判断标准:改动前能口头说清 ① 改了什么 ② 跟其他模块怎么交互 ③ 可能影响哪些上下游。
说不清 → 先读,后改。

---

## 铁律（不可逾越）

> **任何编码都必须严格遵照派库工程化的编码规范要求；上下文和系统与系统之间必须严格对齐，并形成完整规范的相互嵌套和解耦，绝不允许逾越这一鸿沟。**

派生细则(铁律的具体化,违反任一条 = 违反铁律):

1. **工程化对齐** — 编码风格 / 目录结构 / 模块划分 / 类型契约 / 错误处理模式 / 测试约定,**全部对齐 pi-coding-agent 的工程化标准**(见 `docs/ND-SPC.md` + `pi-enterprise/AGENTS.md` + 本文件 §3–§5)。**注意:ND-SPC 配对 + §N 编号小节是本项目自创的整理习惯,不是 pi 原生约定**——pi 用更厚的 JSDoc + 类型做 spec,我们额外加 .spc 是为了让小项目里 spec 不被 JSDoc 淹没。
2. **上下文对齐** — 模块与模块、模块与系统、系统与外部(飞书 / 任何 LLM / 任何 SDK)之间的**数据流契约**必须显式、单一来源、不可绕过;不允许"半路改写 prompt"或"在两个地方各自实现同一段逻辑"。
3. **系统对齐** — 进程边界(screen / PID / 子进程 / IPC)必须显式声明、可观测、可终止;不允许"幽灵进程"或"不知道谁在跑"。
4. **完整规范的相互嵌套** — ND-SPC 一一对应:每个 `.ts` 必须有同名的 `.spc`(契约文档),每个 `.spc` 必须能被同名 `.ts` 实现;启动脚本(`start.sh` / `stop.sh`)与 systemd / screen / PID 文件之间的边界必须显式。
5. **解耦** — 一个模块只负责一件事;跨模块调用走**显式契约**(typed function / typed event),不走"全局变量 / 隐式副作用 / 魔法字符串"。借鉴 pi 的 `*Operations` 模式:每个工具/服务对外暴露可替换的操作接口,不改逻辑改后端。
6. **鸿沟** — 不同子系统之间的边界是**硬墙**:飞书事件不能直接调 pi 的内部接口、pi 的 prompt 不能跨越 conversation store 直接读 JSON、压缩逻辑不能绕过 withLock。任何越界 = 立即回退。

---

## §1 — 对话风格 (pi AGENTS.md "Conversational Style")

- 短、直接、无废话
- 不用 emoji(commit / issue / PR / 代码内全禁)
- 不写寒暄/客套(不说"谢谢 @user"而说"已改")
- 纯技术散文,直奔主题
- **用户问问题,先回答再做改动**(不绕到 implementation 才开始解释)
- **回应反馈或分析时,先说同意/不同意,再说改了什么**
- 写代码时:`// Why:` / `// 副作用:` / `// 匹配上层:` 标签化简注,不长篇散文

---

## §2 — 代码质量 (pi AGENTS.md "Code Quality" + CONTRIBUTING.md)

1. **读全文再动** — 大范围改动 / 编辑未完整读过的文件 / 受审计时,必须先 `Read` 全文,不允许靠 grep 片段拼凑
2. **不写 `any`** — 必要时用 `unknown` + 类型守卫,或具体类型;只有真正没法用其他类型且有 JSDoc 解释时才允许
3. **inline 单调用 helper** — 只在一处用到的单行辅助函数,直接 inline 到调用处
4. **查 node_modules 的实际类型** — 调外部 API 前先看 `node_modules/<pkg>/dist/*.d.ts` 拿真类型,不靠记忆/文档猜
5. **import 只用 top-level** — 禁 `await import()` / `import("pkg").Type` / 动态类型导入
6. **不为了过 type 错降级代码** — 如果是依赖太旧导致 type 错,升级依赖,不绕过
7. **删功能前先问** — 看到"看起来是有意写的代码"想删,先问用户;不要自作主张删
8. **不做向后兼容** — 除非用户明说"保留旧行为",重构/重构/换实现时**直接删旧路径**,不保留双轨
9. **不改生成文件** — 类似 pi 的 `models.generated.ts`,我们的 `dist/` 也是生成产物,手改必丢
10. **不死编码键位 / 路径常量** — 类似 pi 的 `DEFAULT_*_KEYBINDINGS`,我们也有少数可调常量;有可调项走配置表,不要散在代码里

---

## §3 — TypeScript 工程化标准

### 3.1 语言子集 (erasable TypeScript,硬卡)

`tsconfig.json` 已开 `erasableSyntaxOnly: true`,编译期硬卡:

- ❌ `enum` / `namespace` / `module` / `parameter properties` / `import =` / `export =`
- ✅ 判别联合(discriminated union)替代 enum
- ✅ 显式字段 + 构造函数赋值 替代 parameter properties
- ✅ `type` / `interface` 仅用于类型,不参与运行时

理由:Node strip-only 模式,tsc 产物 = 源码擦除类型;任何不可擦除的语法都是隐藏的运行时。

### 3.2 文件组织

```
feishu-bot/
├── src/                # 源码
│   ├── server.ts       # 飞书 WebSocket 入口
│   ├── server.spc      # server.ts 的契约文档(ND-SPC)
│   ├── conversation.ts # 会话持久化
│   ├── conversation.spc
│   ├── pi-cli.ts       # pi 子进程封装
│   └── pi-cli.spc
├── data/conversations/ # 运行时数据(gitignore)
├── test/               # vitest 单测
└── package.json
```

**每一个 `.ts` 必有一个 `.spc` 配对**。删 `.ts` 时必须删 `.spc`,加 `.ts` 时必须加 `.spc`——`scripts/check-spc-pairs.sh` 会强制检查。

**新增模块强制 SPC-first**(2026-06-03 v3 新增,把 §0「理解优先」工件化):

> 三类文件的关系 — **SPC = 设计书**(水龙头/窗户/砖放哪)、**SKILL = 操作手册**(先装哪个后装哪个)、**TS = 施工**。
> 三者缺一不可,且**新增模块必须按 SPC → SKILL → TS 顺序编写**:
>
> 1. **先写 `.spc`**:讲清模块契约(类型/函数/数据流/不变量/错误处理),对齐 pi 原生规范(`ToolDefinition` / `ExtensionAPI` / 判别联合 等)
> 2. **再写 `SKILL.md`**(如该模块是 pi 工具/技能):讲清 Claude/agent 何时调、怎么用、硬限制
> 3. **最后写 `.ts`**:严格按 .spc 实现,不偏离设计
>
> **Why**:`§0 理解优先` 的元规则要求"改前能口头说清做什么/怎么交互/影响谁",SPC-first 把这个"口头说清"沉淀成可审计的设计书,避免"先写代码再凑文档"的反模式。

**存量模块改动**:`SPC` / `SKILL.md` / `TS` 三者**同一 commit 同步更新**(像改 commit message 一样),不强制 SPC-first(改动小,不必重走设计流程)。

**审查/合并**:`check-spc-pairs.sh` + `check-skill-pairs.sh` 检未提交改动,改 `.ts` 没动 `.spc` / `SKILL.md` 即警告。

### 3.3 三件套契约 (v4 新增,把"约束即质量"钉成铁律)

**Why 必要**:本项目铁律要求"少而精",意味着每一份代码必须先有明确的来由——SPC 钉契约、SKILL 钉用法、TS 是施工。三者缺一不可,这是把"约束即质量"工程化(2026-06-04 用户确认)。

**三条硬规则**:

| 编号 | 规则 | 含义 |
|---|---|---|
| **P1** | **SPC 没写完 = 禁止写 TS** | 新增/重写模块必须先有 .spc;契约没想清楚,代码就无从写起 |
| **P2** | **SKILL.md 没写完 = 禁止写 TS** | 新增/重写工具或扩展必须先有 SKILL.md;agent/Claude 的调用契约必须先于实现 |
| **P3** | **编译系统只认 .ts;.spc 和 SKILL.md 是文档/元数据,不在打包路径上** | tsconfig 不动;dist 不装 .spc;SKILL.md 走 pi 自己的 skills loader |

**三件套关系图**:

```
┌─────────────────┐   钉契约   ┌──────────────────┐   钉用法   ┌─────────────┐
│  .spc (设计书)  │ ─────────→ │ SKILL.md(操作手册)│ ─────────→ │  .ts (施工)  │
│  - 类型/函数    │            │  - 何时调         │            │  - 严格按    │
│  - 数据流       │            │  - 怎么用         │            │    .spc 实现 │
│  - 不变量       │            │  - 硬限制         │            │  - 不偏离    │
│  - 错误处理     │            │                  │            │    设计      │
└─────────────────┘            └──────────────────┘            └─────────────┘
       │                                                                  │
       │  人读                                                            │  编译产物
       ↓                                                                  ↓
   git tracked                                                      feishu-bot/dist/
```

**编译边界**(哪些进 dist,哪些不进):

| 文件 | 角色 | 编译产物? | 加载方 |
|---|---|---|---|
| `.ts` | 源代码 | ✅ 进 `feishu-bot/dist/` | `tsc` |
| `.spc` | 设计书(人读) | ❌ 不进 | 人类 + agent 阅读 |
| `SKILL.md` | agent 元数据 | ❌ 不进 | pi 自己的 skills loader |

**agent.md 的角色**:

`agent.md` 是**规范文件,不是构建配置**。它约束的是 **AI 行为**(该怎么做事),不是 **代码行为**(代码怎么跑)。所以它不需要"参与编译",只需要"每次会话被加载"。

**与 §3.2 SPC-first 的关系**:§3.2 是流程顺序(谁先写谁后写),本节是契约(为什么必须这么配)。两者并列,不可替代。

### 3.4 §N 编号小节(本项目约定)

每个 `.ts` 内部按 `§1` `§2` `§3` ... 划分逻辑小节。规则:

- 顶部 JSDoc 写 `§1 — 模块说明`:模块名 / 用途 / 关键不变量 / 与上层的契约
- 函数级别不强制 §N,但**相关的函数 / 类型 / 常量必须聚到同一个 `// ── <name> ──` 分隔块内**
- 分隔块统一用 70 个 `─` 字符

### 3.5 类型契约

- **公共 export 必有 JSDoc**(一句话讲清契约 + 关键不变量)
- **判别联合**而非继承:`{ kind: "text", ... } | { kind: "image", ... }` 而不是 class 继承
- **interface 用于数据形状,type 用于联合 / 工具类型**
- **不暴露 `any`**
- **import 只用 top-level**

### 3.6 错误处理(见 §6 越规登记)

- 当前约定:try/catch,**不**强制 Result<T, E> 模式
- **Why 简单粗暴 > Result**:本仓库架构选择是"print 模式 + 50 行搞定",不引入 pi 内部的 `Result<T, E>` 抽象。Result 会改函数签名,影响面太大,不值
- **兜底原则**:进程级异常(pi 报错 / abort / 网络挂)→ 用户可见的"❌ ... 失败: <message>",**永不静默吞错**
- **副作用清理用 `finally`**:临时文件 / 子进程 / 锁 必清

### 3.7 注释

- 中文注释(与用户语言一致)
- JSDoc 一行讲清契约;不写"为什么这么写"的长篇散文(`Why` 写在 `.spc` 里)
- 代码内 `// Why:` / `// 匹配上层:` / `// 副作用:` 标签化简注

---

## §4 — 工具链

### 4.1 Biome(lint + format)

- 配置文件:`biome.json`(项目根)
- 缩进:tab(3 字符宽)
- 行宽:120
- **改完代码必跑**:`npm run check`(项目根)——**errors / warnings / infos 全部清零才能提交**(对齐 pi AGENTS.md "Fix all errors, warnings, and infos before committing")
- 自动修复:`npm run check:fix`

### 4.2 ND-SPC / SKILL 配对检查

- 脚本:
  - `scripts/check-spc-pairs.sh` — `.ts` ↔ `.spc` 配对
  - `scripts/check-skill-pairs.sh` — `SKILL.md` ↔ 实现 `.ts` 配对(v3 新增)
- 命令:
  - `npm run check:spc` 检 SPC 全量;`check:spc:changed` 检未提交;`check:spc:staged` 检已暂存
  - `npm run check:skill` 检 SKILL 全量;同上 `:changed` / `:staged` 变体
  - `npm run check:all` 跑 `check` + `check:spc` + `check:skill` 三件套
- **新增 / 删除 .ts 必同步 .spc + SKILL.md**(per §3.2 SPC-first + §3.3 三件套契约)
- `*.test.ts` 不强制 SPC 配对(测试是验证,不是契约);SKILL 配对同样跳过
- **SKILL 配对规则**(防 SKILL.md 描述幽灵工具):
  - `.pi/skills/<name>/SKILL.md` → 找 `<name>/<name>.ts`(同目录,如 result-presenter)
  - 找不到 → 找 SKILL.md frontmatter 的 `references:` 字段指向的 .ts(如 `.pi/extensions/query.ts`)
  - 找不到 → 找 SKILL.md frontmatter 的 `documentation-only: true` 标记(纯文档型 skill,如 startup/web-search)
  - 都不满足 → 报错

### 4.3 TypeScript 编译

- `feishu-bot/tsconfig.json`:**`strict: true` + `erasableSyntaxOnly: true`**(硬卡,见 §3.1)
- `npm --prefix feishu-bot run build` (`tsc`) → `feishu-bot/dist/`
- **`feishu-bot/dist/` 是构建产物,可清;`.spc` 是文档,不在 dist 内,绝不能清**
- `tsconfig.test.json` 单独给 vitest 类型检查用(`rootDir: "."` 包含 test/)

### 4.4 测试(vitest)

- 纯逻辑(无 IO)必须配 vitest 单测:`feishu-bot/test/*.test.ts`
- 跑测:`cd feishu-bot && npx vitest --run`
- 改完测试必跑、迭代到过(对齐 pi "If you create or modify a test file, run it and iterate")
- IO 路径(飞书 / pi / 文件)不强制单测(成本太高),用 `npm run check:spc` 配对检查兜底

---

## §5 — 进程与生命周期

### 5.1 启动

- `./start.sh`:环境加载 → tsc 编译 → 杀旧进程(5 层:screen / PID / pgrep / lsof / 二次校验)→ 起新进程
- **绝不允许"看起来跑了但其实是旧代码"`start.sh` 必须无条件强杀任何旧进程**

### 5.2 停止

- `./stop.sh`:与 `start.sh` 镜像的 5 层清理
- 幂等:没服务时也允许运行(不报错)
- 退出 1 表示"清不干净"(打印残留 PID)

### 5.3 PID 文件

- `/tmp/enterprise-mvp-{proxy,feishu}.pid`
- WS / HTTP 连上后写入,stop.sh 据此强杀
- 启动失败未写入 → stop.sh 退化为 pgrep / lsof 兜底

### 5.4 屏幕 / tmux

- `screen` session 名:`enterprise-mvp-proxy` / `enterprise-mvp-feishu`
- 不在 screen 里跑 `npm test` / `tsc --watch`(会污染日志)

---

## §6 — User Override 登记(显式越规清单)

> pi AGENTS.md "If the user's instructions conflict with any rule in this document, ask for explicit confirmation before overriding. Only then execute their instructions."

本项目当前有 1 条显式越规(已与用户确认,2026-06-03 写入):

| 越规 | 默认规则 | 本项目做法 | Why |
|---|---|---|---|
| **错误处理不用 Result<T,E>** | pi 用 Result 模式,函数签名 `(args) => Result<T, E>` | 保持 try/catch,函数返回 `T \| null` 或 `Promise<T \| null>` | "简单粗暴"原则,改签名影响面大,不值 |

**登记规则**:
- 新增越规前,先在本表加一行(写清默认规则 + 我们的做法 + Why + 确认日期),再动代码
- 旧越规不适用了,直接删行,不留死记录
- 越规列表是 agent 必读,人也要读

---

## §7 — 供应链 (pi "Dependency and Install Security" 简化版)

- **直接依赖精确锁版本**:本项目无 `package-lock.json` 内部多包管理需求,但 `.npmrc` 仍开 `save-exact=true` 避免 `^` 浮动
- **`npm install` 必带 `--ignore-scripts`**:本地和 CI 都用,避免依赖 lifecycle 脚本被自动执行
- **lockfile 变更 = 代码审查**:改了 `package-lock.json` 必须 review 每一行,不允许自动"顺手"更新
- **不为了过 type 错降级依赖**:依赖太旧 → 升级,不允许 pin 到更老绕过

---

## §8 — Git / 提交

- 提交前:`npm run check && npm run check:spc` 必须过
- 不主动 commit —— 等用户说"提交"再提交
- 不强制 commit message 格式(不像 pi-enterprise 那样锁 Conventional Commits)
- 多 agent 并发场景(不适用于本项目但记录):明确路径 `git add <path>`,不用 `-A` / `.`

---

## §9 — 鸿沟清单(铁律 §6 的具体化)

| 边界 | 不允许 |
|---|---|
| 飞书事件 → pi 内部 API | 调 pi 的 RPC / 内部函数;只能 spawn `pi -p` |
| `conversation.ts` → 飞书 SDK | 引入 `@larksuiteoapi/node-sdk`;只看 JSON 文件 |
| `server.ts` → conversation JSON 路径 | 硬编码路径;必须走 `dataDir()` |
| `pi-cli.ts` → 飞书事件 | 调 `lark.Client`;只看 stdin/stdout 协议 |
| `start.sh` / `stop.sh` → TS 内部 | 调 `npm` / `tsx` 之外的运行时 |
| 压缩逻辑 → conversation 文件 | 绕过 `withLock` 直接 `writeFile` |
| 测试 → 飞书 SDK | `test/*.ts` 不引入 lark Client(用 mock / fake) |
| agent → dist/ | 手动改 `feishu-bot/dist/`,改了下次 `tsc` 必丢 |

任何越界 = 立即回退 + 重新设计。

---

## §10 — 命令运行约束 (pi "Commands")

- 改完代码:`npm run check`(全量输出,不 tail)—— errors / warnings / infos 全清零
- **不主动跑 `npm run build` / `npm test`** —— 用户说跑才跑(避免误触发 e2e / 长时间构建)
- 改了测试文件 → 跑那个测试,迭代到过,不要跳过
- e2e / 集成测试不直接全跑(对齐 pi "Never run the full vitest suite directly")

---

## 变更日志

- 2026-06-03：初版。铁律 + TypeScript 子集 + §N 约定 + 工具链 + 进程生命周期 + 鸿沟清单。
- 2026-06-03：v2 重写。补齐 6 条 pi 漏掉的真规则(对话风格 / 读全文 / 查 node_modules / inline 单调用 / 删前问 / 不做向后兼容);"理解优先"升级为 §0 元规则;新增 §6 User Override 登记(显式越规清单)、§7 供应链、§10 命令运行约束;tsconfig `erasableSyntaxOnly: true` 正式硬卡;明确 ND-SPC + §N 是本项目约定(非 pi 原生)。
- 2026-06-03：v3 强化 §3.2 — 新增模块强制 SPC-first (SPC → SKILL → TS 顺序);存量微改 SPC/SKILL/TS 同步 commit。理由：把 §0「理解优先」工件化,杜绝"先写代码再凑文档"。新增 `scripts/check-skill-pairs.sh` + `npm run check:skill` 防止 SKILL.md 描述幽灵工具;`check:all` 串联三件套。emoji 严格化:全项目 .ts 内 14 + 13 = 27 处 emoji 清理(per §1)。
- 2026-06-04：v4 新增 §3.3 三件套契约 — 把"约束即质量"钉成铁律:P1 SPC 没写完 = 禁写 TS;P2 SKILL.md 没写完 = 禁写 TS;P3 编译只认 .ts,.spc/SKILL.md 是文档不进 dist。三件套关系图(设计书 → 操作手册 → 施工) + 编译边界表 + agent.md 角色说明(规范不是构建配置)。§3.4-§3.7 顺延。理由:用户确认"项目文件哪怕一变三也是必要的",把它从"流程建议"升级为"硬规则"。
- 2026-06-04：v4.1 P2 双向扫 + 13 处 emoji 清理 — `check-skill-pairs.sh --staged/--changed` 加 B 段(`.ts → SKILL.md` 反向检查,实施 §3.3 P2);`check-spc-pairs.sh` / `check-skill-pairs.sh` / `install-spc-precommit.sh` 13 处 emoji → `[OK]`/`[!]`/`[X]`(per §1);`install-spc-precommit.sh` `SPC_SNIPPET` → `TRINITY_SNIPPET` 一并装 P1+P2。端到端验证:test 分支制造 P1 违规(无 .spc)和 P2 违规(无 SKILL.md)均被 hook exit 1 拦截。
