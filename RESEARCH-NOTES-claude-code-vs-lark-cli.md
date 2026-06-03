# Claude Code 团队工作原则 vs lark-cli 文档库工作法

> **本文目的**：把两套看似不同、其实互补的 AI 时代工作方法论放在一起比照，识别共识、看清差别、找出我们 enterprise-mvp 真正缺的那块拼图。

## 0. 阅读对象与适用范围

本文是 enterprise-mvp 4 份研究笔记的第 4 份，依赖但不强制要求前 3 份：

- `RESEARCH-NOTES-lark-cli.md` — lark-cli 源码架构（11 节）
- `RESEARCH-NOTES-lark-cli-skills.md` — SKILL.md 格式 + LJG 认知技能（8 节）
- `RESEARCH-NOTES-lark-cli-ops.md` — 2.0 愿景 + ops + quality 文档（8 节）

如果你只读这一篇，能拿到 80% 的判断；剩下 20% 是 lark-cli 的具体技术细节，需要前 3 份支撑。

## 1. 两套体系的来源

### 1.1 Claude Code 5 条工作原则

来源：Fiona Fung（Claude Code 团队工程总监）在 2026 年 6 月初的一次内部分享，由腾讯新闻 / AIHOT 转载，作者卡兹克整理。

**5 个旧流程正在失效的领域**（起点：写代码不再贵）：

1. **规划方式**：JIT 规划，原型先行，文档可选
2. **代码所有权**：谁写的代码变成了奇怪的问题
3. **代码评审**：新的规模、新的形态、新的工具
4. **团队构成**：角色在模糊化
5. **知识共享**：文档不再是唯一的真相来源

**5 个对应的新规范**：

1. 让人类判断力聚焦在真正需要的地方
2. 新人入职成本大幅降低（一周可开始产出代码）
3. 少做前期规划，多做原型
4. 招聘看重创造力与判断力，不看纯产出速度
5. 组织架构更扁平，管理者从一线干活开始

**3 条最看重的执行原则**：

- 保持团队尽可能扁平
- 如果 Claude 能做就让 Claude 做
- **人不会主动删流程，你得主动站出来指名道姓地砍**（最难的一条）

**3 个 Fiona 自己也没答案的开放问题**：

- 是否还需要单独的 iOS 和 Android 团队？
- 全自动 review 能推到多远？
- 角色模糊化时怎么确保每个角色对产出有信心？

**贯穿全文的口号**：

- "Building is cheap, arguing is expensive"
- "Taste is scarce, typing is not"
- "subtly wrong is still wrong"
- "Pick your noisiest workflow. Ask if it still earns its place."

### 1.2 lark-cli 文档库工作法

来源：lark-cli 项目（飞书官方 Go CLI）`docs/` 目录下的 22 份文档 + 源码。lark-cli 是为 AI Agent 设计的 CLI 工具（不是给人用的 CLI），其工程文化系统化地沉淀在文档里。

**核心范式**：CLI 从"executor（执行器）"演化为"AI 意图编译器（AI intent compiler）"——2.0 愿景。1.0 的 2500+ API 不是被抛弃，而是被 2.0 重新组合成 pipeline 的"动作单元"。

**关键工程方法论**：

| 类别 | 代表文档 | 核心方法 |
|---|---|---|
| 范式 | `23-lark-cli-2.0-分析与愿景.md` | 洋葱模型、概率衰减数学 |
| 契约 | `05-CLI输出契约.md`、`07-错误码目录.md` | stdout=数据, stderr=进度; AgentHint 7 种 action |
| 错误 | `18-故障模式与影响分析FMEA.md` | 48 故障模式 × RPN = S × O × D |
| 恢复 | `19-标准操作程序SOP.md` | 18 个 SOP，按退出码索引的决策树 |
| 决策 | `15-ADR` 系列 | 决策记录 + 被拒绝方案 + 后果 |
| 质量 | `10-测试策略矩阵.md` | 60% unit / 25% integration / 15% E2E |
| 度量 | `03-非功能需求与SLA.md`、`12-可观测性设计.md` | P50 < 200ms 启动, < 500MB 内存, > 99.5% uptime |
| 安全 | `08-威胁模型` | 攻击面 + 威胁等级 + 缓解措施 |
| 架构 | `arc42` | 6 个可验收质量场景 |

### 1.3 两套的根本定位差别

| 维度 | Claude Code 5 条 | lark-cli 工作法 |
|---|---|---|
| 读者 | **工程领导者** | **AI Agent 工程师** |
| 起点 | "瓶颈转移"——人 + 文化 | "范式转变"——接口 + 契约 |
| 关注 | 团队在 AI 时代怎么运转 | 工具怎么被 AI 消费 |
| 粒度 | 5 条粗原则 | 22 份细文档 + 源码 |
| 落点 | 心态、习惯、角色 | Schema、错误、ADR、SLA |
| 时间维度 | 这季度该做什么 | 5 年后该长成什么样 |
| 文化强度 | 强（harness + 自留地） | 弱（不写文化，只写工程） |

**一句话总结**：Claude Code 关心"人 + AI 怎么协奏"，lark-cli 关心"AI 优先的工程文化该长什么样"。两者既不冲突也不重叠，是同一个变革的两面。

## 2. 共识对照

看似两套完全不同的语言，背后是高度同源的方法论。

| Claude Code 原则 | lark-cli 对应设计 | 共识内核 |
|---|---|---|
| JIT 规划，原型先行 | 元数据驱动 + 新增 API 0 代码 | 决策**推迟到最后一刻** |
| 自动化 = 肌肉记忆 | 14 个 LJG 认知技能封装思维动作 | 把"判断"封装成可复用模块 |
| Trust but verify | AgentHint 让 AI 可恢复 | 信任有边界，**兜底可量化** |
| 角色模糊化 | SKILL.md 不区分"谁"执行 | 角色是次要的，**任务定义**是首要的 |
| 主动删流程 | FMEA + SOP 用数据驱动 | 流程不能靠惯性续命 |
| Taste is scarce | CRITICAL preamble 列"什么不能做" | 边界比能力更稀缺 |
| Building is cheap | YAML 声明式比命令式更便宜 | 实物 > 描述 |
| Pick your noisiest workflow | RPN 排序找最 noisy 故障 | **数据驱动优先级** |
| Harness + 自留地 | 核心方向统一，具体怎么用各组件自定 | **给方向不给剧本** |
| 招聘看 taste | LJG 14 技能把"品味"沉淀成可学习模块 | 品味可以**被工程化** |
| 让 Claude 做能做的 | AgentHint 7 种 action 让 AI 自主恢复 | **AI 的自主权**有明确边界 |

**对这一栏的判断**：Claude Code 5 条原则是 lark-cli 整套文档库的"软实力压缩包"——所有 lark-cli 的硬核工程决策背后，都站着一个 Claude Code 风格的组织哲学。反之亦然，lark-cli 是 Claude Code 哲学的"硬实力展开"。

## 3. 真正的差别（互补空间）

这是本文最值钱的一节。共识之外，两套体系各自覆盖的盲区。

### 3.1 思维起点的差别

| | Claude Code | lark-cli |
|---|---|---|
| 起点问题 | "AI 时代**公司**该怎么运转" | "AI 时代**工具**该怎么设计" |
| 隐含假设 | 写代码不再贵 | CLI 是 executor 不是 compiler |
| 关注层 | 流程 / 角色 / 文化 | 接口 / 契约 / 错误 / Schema |

**互补性**：一个看现状重组，一个看未来重写。分开看都完整，合起来才看到整张地图。

### 3.2 风险倾向的差别

| | Claude Code | lark-cli |
|---|---|---|
| 默认姿态 | 鼓励试错（"原型先行"） | 强调约束（"CRITICAL preamble"） |
| 失败观 | "theater"（仪式）该砍 | FMEA 48 模式该修 |
| 决策时机 | JIT（最后一刻做恰好够的规划） | ADR（记录 + 拒选方案） |
| 决策方式 | "Building is cheap"（实物判断） | "数据 + 流程"（结构化判断） |

**互补性**：Claude Code 偏激进（早动起来再说），lark-cli 偏保守（先把约束写清楚再动）。前者防"想太多"，后者防"乱来"。

### 3.3 度量与可观测性的差别

| | Claude Code | lark-cli |
|---|---|---|
| 度量 | **缺**（没有 SLA、没有指标） | P50 / P99 / 内存 / uptime 全有 |
| 可观测性 | 没提 | 12-可观测性是独立模块，5+ 个核心 metrics |
| 错误处理 | 哲学层面（"trust but verify"） | 工程层面（AgentHint 7 种 action） |
| 测试 | 缺具体策略 | 60/25/15 测试金字塔 |
| 安全 | 没提（默认信任团队） | 8-威胁模型 + HMAC 协议 + build-tag |

**互补性**：lark-cli 是工程师文化（一切可量化），Claude Code 是产品文化（先让团队跑起来）。前者补"看不见"的盲区，后者补"跑不动"的盲区。

### 3.4 失败观的差别

| | Claude Code | lark-cli |
|---|---|---|
| 反什么 | 反**形式主义**（没用的会、没用的文档） | 反**技术债**（没处理的故障模式、没测的边界） |
| 工具 | 砍流程、砍会议 | FMEA、ADR、SOP |
| 谁负责 | 团队 + 管理者 | 工程师 + 工具链 |
| 度量标准 | "这个会还配占着这个位置吗？" | "这个故障的 RPN 排第几？" |

**互补性**：Claude Code 反"软"浪费（时间/注意力），lark-cli 反"硬"浪费（故障/债务）。两套都是"反浪费"，但对象不同。

### 3.5 文化与工程的差别

| | Claude Code | lark-cli |
|---|---|---|
| 文化描述 | 强（harness + 自留地、品味、习惯） | 弱（不写文化，只写工程） |
| 工程沉淀 | 弱（5 条原则，无具体操作指南） | 强（22 份文档 + 源码） |
| 知识传播 | 通过会议、招聘、习惯 | 通过文档、Schema、ADR |
| 长期可执行性 | 依赖"英雄"（Fiona 这种 leader） | 依赖系统（不依赖任何个人） |

**互补性**：lark-cli 的工作法是"英雄退场后的工程化版本"——把 Claude Code 那种依赖工程总监个人判断的文化沉淀成了可复用的文档和契约。这是更高一阶的工程成熟度。

## 4. 综合洞察

### 4.1 反熵的两种力

**Claude Code 5 条本质是反熵增**——主动删流程、主动简化组织、主动砍会、主动模糊角色。熵增是组织在无外力下变复杂、变低效的自然趋势，Claude Code 用"做减法"对抗它。

**lark-cli 工作法本质是反熵减**——主动加结构（ADR/FMEA/SOP/Schema/元数据）。熵减是把无序变有序的过程，lark-cli 用"做加法"对抗它。

**二者方向相反但同源**：都是为了对抗组织/系统在 AI 时代的退化。

**真正的 AI Native 组织需要同时具备这两种相反的力**——左手砍流程、右手建结构。合起来叫**有纪律的敏捷**。

只砍不加 = 无政府 AI（跑得快但乱）
只加不砍 = AI 时代的瀑布（秩序井然但僵化）

### 4.2 互补的四个缺口

两套体系各覆盖了一半的地图。**两边都没谈**的有四件事：

| 缺口 | 谁该补 | 怎么补 |
|---|---|---|
| Claude Code 没有量化 | lark-cli 的 SLA / RPN | 把 RPN/SLA 引入团队节奏（每个迭代打 SLA 分） |
| lark-cli 没有文化 | Claude Code 的 harness + 自留地 | 核心方向统一（harness），具体怎么用各组件自定（自留地） |
| **AI 失败时人怎么反应** | **两边都没补** | 缺一个"团队级 resilience playbook"——AgentHint 是给 AI 看的恢复提示，需要一个"人看的恢复手册" |
| **谁有权拒绝 AI 提案** | **两边都没补** | 缺"否决权设计"——FMEA 是给 AI 的边界，但谁有权推翻 AI 决策？按什么流程？ |

第 3、4 个缺口是两套体系的共同盲区——它们都假设"AI 失败是工程问题"或"AI 失败是组织问题"，但忽略了**AI 失败是一个跨工程 + 组织 + 决策权的问题**。这是企业级 AI 项目最危险的盲区。

### 4.3 那个未解的悖论

- Claude Code 说"过度规划就是浪费"
- lark-cli 写了 22 份规划文档
- 这两件事同时为真吗？是的。

**lark-cli 的 22 份是沉淀型**（写一次长期复用、给未来的 AI 看的接口契约、给未来的工程师看的决策记录）。
**Claude Code 反对的是前置型**（为单次决策写大文档、为单次发布写大需求）。

**判断标准**：

> 这份文档是给未来的自己 / 别人 / AI 看，还是为当前这次决策服务？
>
> - 前者**该写**（沉淀型，对抗熵增）
> - 后者**该砍**（前置型，制造熵增）

这个标准可以推广到一切"要不要写文档"的争论。

### 4.4 AI 时代的新学科雏形

Fiona 的清单是"5 个旧流程正在失效"——失效的本质是**写代码不再贵**，所以规划的 ROI 重写了。

lark-cli 的清单是"1.0 的 7 个天花板"——天花板本质是**CLI 是 executor 不是 compiler**，所以工具的接口契约重写了。

两者殊途同归地指向一件事：**当 AI 接管执行，"决策的位置"才是真正稀缺的东西**。

- Claude Code 关心决策的**时间位置**（JIT，不要前置）
- lark-cli 关心决策的**结构位置**（Schema/ADR，让机器能读懂决策）
- 两者合起来 = "**AI 时代的决策工程**" 这门新学科的雏形

**决策工程**研究的核心问题：

- 决策应该放在流程的哪个时间点？（JIT）
- 决策应该用什么结构表达？（Schema）
- 谁有权做哪种决策？（否决权设计）
- 决策错了怎么恢复？（resilience playbook）
- 决策对了怎么沉淀？（ADR）
- 决策的成本怎么度量？（RPN）

这 6 个问题，目前没有教科书、没有标准、没有成熟答案。但 lark-cli 已经在第 2/4/5/6 题上有了 60-70 分的答卷，Claude Code 在第 1 题上有了清晰的方向。

### 4.5 一个真正的方法论冲击

> Claude Code 给了我们**做减法的勇气**（砍流程、砍会议、砍角色、砍前置规划）。
>
> lark-cli 给了我们**做加法的纪律**（加 Schema、加 ADR、加 FMEA、加 SOP、加元数据）。
>
> 企业级 AI 项目最大的陷阱，是只学了一半——
>
> - 只做减法 = "无政府 AI"（跑得快，崩得也快）
> - 只做加法 = "AI 时代的瀑布"（秩序井然，5 年后没人用）
>
> **两者并行，才是有纪律的 AI Native。**

## 5. 对 enterprise-mvp 的具体落点

把两套体系映射到 enterprise-mvp（飞书 bot + 搜索代理），按优先级排列。

### 5.1 P0（必须做，立刻做）

| 借鉴对象 | 落点 | 出处 |
|---|---|---|
| lark-cli | feishu-bot 错误响应抄 AgentHint schema | `RESEARCH-NOTES-lark-cli-ops.md` § 4.4 |
| lark-cli | feishu-bot 写 3-5 个 ADR（每个重要决策留记录 + 拒选方案） | `RESEARCH-NOTES-lark-cli-ops.md` § 6 |
| Claude Code | 每个 LLM 调用都问"本地兜底版本是什么" | Fiona "Trust but verify" |
| **新发现** | 写一份"团队级 resilience playbook"——AI 失败时人该按什么 SOP 走 | 补两套体系都没补的盲区 |

### 5.2 P1（季度内完成）

| 借鉴对象 | 落点 | 出处 |
|---|---|---|
| lark-cli | feishu-bot 写 FMEA（哪怕只列 6 个最高风险模式） | `RESEARCH-NOTES-lark-cli-ops.md` § 3 |
| lark-cli | feishu-bot 写 SOP（5-8 个核心 SOP，按退出码索引） | `RESEARCH-NOTES-lark-cli-ops.md` § 4 |
| lark-cli | feishu-bot 写 6-8 个 QA scenarios | `RESEARCH-NOTES-lark-cli-skills.md` § 7 |
| Claude Code | feishu-bot 季度评审：列 noisiest workflow 一刀砍 | Fiona "Pick your noisiest workflow" |
| Claude Code | 给团队设计 harness（核心统一） + 自留地（细节自定） | Fiona 3 条原则 |
| **新发现** | 写一份"AI 决策否决权手册"——谁有权、在哪些场景、按什么流程推翻 AI 决策 | 补两套体系都没补的盲区 |

### 5.3 P2（半年内完成）

| 借鉴对象 | 落点 | 出处 |
|---|---|---|
| lark-cli | feishu-bot 写测试策略（60/25/15 金字塔） | `RESEARCH-NOTES-lark-cli-ops.md` § 5 |
| lark-cli | feishu-bot 写可观测性（5 个核心 metrics + 告警阈值） | `RESEARCH-NOTES-lark-cli-ops.md` § 6 |
| lark-cli | feishu-bot 写 SLA（启动延迟 / 内存 / uptime） | `RESEARCH-NOTES-lark-cli-ops.md` § 7 |
| Claude Code | 周会硬塞 5 分钟"该不该删这个会"环节 | Fiona 3 条原则第 3 条 |
| **新发现** | 把 enterprise-mvp/AGENTS.md 重写成"决策工程"框架文档 | 第 4.4 节新学科 |

### 5.4 P3（未来考虑）

| 落点 | 出处 |
|---|---|
| feishu-bot 写 RCA 流程（5 Whys + 复盘模板） | `RESEARCH-NOTES-lark-cli-ops.md` § 8 |
| 把 enterprise-mvp 重命名为"AI 时代的飞书消息接入层" | 第 4.5 节方法论冲击 |

## 6. 附录：3 个未解问题的延伸思考

Fiona 自己也没答案的 3 个问题，对我们 enterprise-mvp 也有直接意义：

### 6.1 是否还需要单独的 iOS 和 Android 团队？

**对企业级飞书 bot 的映射**：

- 是否还需要"前端工程师"和"后端工程师"的清晰边界？
- 是否还需要"对话设计"和"功能设计"的清晰边界？
- 我们 feishu-bot 的 PM、工程师、设计师角色是否也需要重新设计？

**判断**：短期内需要保留角色定义（用于招聘和能力评估），但**任务分配上必须模糊化**。具体怎么做——参考 Claude Code 的"harness + 自留地"模式：核心是"AI Agent 能做的让 AI 做"，剩下的模糊地带由人类协商。

### 6.2 全自动 review 能推到多远？

**对 feishu-bot 的映射**：

- LLM 的代码 review 能推到多远？需要人类 review 哪些部分？
- feishu-bot 的 LLM 调用结果需要人 review 哪些？完全自动还是抽样？
- "够快"和"漏掉了什么"之间的线在哪里？

**判断**：这正是 P0 的"团队级 resilience playbook"要回答的问题。**永远保留人 review 的权利，但不断重新评估这条线**——这正是 Fiona 说的"动态平衡"。

### 6.3 角色模糊化时怎么确保产出质量？

**对 feishu-bot 的映射**：

- 如果 feishu-bot 既是开发又是测试，那质量怎么保证？
- 如果 AI 既是执行又是评审，那标准怎么统一？

**判断**：用 lark-cli 的 RPN + SOP 解决。**质量不靠"谁负责"保证，靠"流程能识别 + 流程能恢复"保证**。这正是 FMEA 48 模式 + 18 个 SOP 存在的理由——它们不假设"人是哪个角色"，只假设"故障是什么模式"。

## 7. 最后一句

> **Claude Code 是"做减法的勇气"，lark-cli 是"做加法的纪律"。**
>
> **企业级 AI 项目最大的陷阱，是只学了一半。**
>
> **两者并行，才是有纪律的 AI Native。**
>
> **而我们 enterprise-mvp 的目标不是"做一个飞书 bot"，是"成为飞书消息的 AI 时代接入层"——这件事，需要左手砍流程、右手建结构，一起做。**

## 8. 附：4 份研究笔记的索引

| 文件 | 主题 | 字数 |
|---|---|---|
| `RESEARCH-NOTES-lark-cli.md` | lark-cli 源码架构（11 节） | ~19K |
| `RESEARCH-NOTES-lark-cli-skills.md` | SKILL.md 格式 + LJG 认知技能（8 节） | ~20K |
| `RESEARCH-NOTES-lark-cli-ops.md` | 2.0 愿景 + ops + quality 文档（8 节） | ~27K |
| `RESEARCH-NOTES-claude-code-vs-lark-cli.md`（本文） | 两套体系对比 + 决策工程雏形 | ~16K |

**4 份笔记的核心交叉引用**：

- 本文 §2 的"共识"表，每一行都在前 3 份笔记中有具体出处
- 本文 §3 的"差别"表，每一行都对应一份具体文档或一个具体原则
- 本文 §4 的"综合洞察"，是前 3 份笔记的横向打通
- 本文 §5 的"落点"，是 4 份笔记的纵向落地
