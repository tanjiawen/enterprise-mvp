# Enterprise MVP 开发规范

> 源自 2026-06-01 实践总结，PI 工厂原则的固化记录。

---

## 一、核心原则：PI 工厂零配件模式

```
PI 工厂有什么规格，我们就生产什么配件
PI 工厂需要什么规格，我们就做什么配件
```

**本质**：不发明、不创造、不重构 PI 已有的模式。PI 是什么，我们就严格复刻什么。

---

## 二、PI 工具文件标准格式

每个工具文件（`tools/*.ts`）必须包含 **§ 分节清单**，格式如下：

```typescript
/**
 * {tool_name} tool — 一句话功能描述
 *
 * §1  — imports
 * §2  — 常量（可选）
 * §3  — session_start hook（可选，sidecar 依赖时必须有）
 * §4  — 工具注册
 * §5  — Execute
 * §6  — 类型（文件底部）
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
// §1

// ============================================================================
// §1 — Imports
// ============================================================================

// §1

// ============================================================================
// §2 — 常量（仅当工具有内部常量时需要）
// ============================================================================

// §2

// ============================================================================
// §3 — session_start: {一句话说明}
// ============================================================================
// 说明：为什么需要这个 hook，调用了什么，失败怎么办

// §3

// ============================================================================
// §4 — 工具注册
// ============================================================================

function register{ToolName}Tool(pi: ExtensionAPI): void {
  pi.registerTool({
    // §4 — 注册体
  });
}

// ============================================================================
// §5 — Execute
// ============================================================================

async execute(
  _toolCallId: string,
  params: { /* ... */ },
  _signal: AbortSignal | undefined,
  _onUpdate: (update: unknown) => void,
  _ctx: unknown,
): Promise<{ content: { type: "text"; text: string }[]; details: unknown }> {
  // §5
}

// ============================================================================
// §6 — 类型（就近声明在文件底部）
// ============================================================================

// §6
```

---

## 三、每条 § 规范的 why

| § | 内容 | why |
|----|------|-----|
| §1 | Imports | 明确依赖边界，只 import 需要的，`type` 关键字避免运行时开销 |
| §2 | 常量 | URL、timeout 等可配置值抽常量，部署时只改常量不改逻辑 |
| §3 | session_start hook | **sidecar 模式必须有**。每次会话探测一次，幂等设计：probe→launch，失败不抛错 |
| §4 | 工具注册 | 函数式直接 `registerTool()`，无包装。`promptSnippet` + `promptGuidelines` 引导模型何时调用 |
| §5 | Execute | 5 参数，`_` 前缀表示本工具不用但必须保留；解构 + 默认值在函数头；`AbortController` + `setTimeout` 独立超时 |
| §6 | 类型 | 就近声明在文件底部；共享类型放 `utils/` 模块 |

---

## 四、Execute 标准步骤

```typescript
// 1. 解构参数 + 默认值
const { query, engine = "cross", num = 5 } = params;

// 2. 参数白名单校验（防御式）
if (!["markdown", "html", "console"].includes(format)) {
  throw new Error(`format 必须是 ...，当前值：${format}`);
}

// 3. 调用下游（proxy / API / shared module）
const endpoint = `${PROXY_URL}/search/${engine}`;
const payload = { query, num: Math.min(Math.max(1, num), 20) };

// 4. AbortController + setTimeout 超时
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
const response = await fetch(endpoint, { signal: controller.signal });
clearTimeout(timeoutId);

// 5. 错误处理：先 instanceof 再判 name
} catch (err) {
  if (err instanceof Error && err.name === "AbortError") {
    throw new Error(`操作超时（X秒）...`);
  }
  throw new Error(`操作失败：${err instanceof Error ? err.message : String(err)}`);
}

// 6. 非 2xx 处理
if (!response.ok) {
  throw new Error(`服务错误：HTTP ${response.status}`);
}

// 7. JSON parse with try/catch
let json: unknown;
try { json = await response.json(); } catch {
  throw new Error("无效的 JSON 响应");
}

// 8. 渲染或处理数据

// 9. 返回 pi 标准格式
return {
  content: [{ type: "text", text: rendered }],
  details: { /* 元数据 */ },
};
```

---

## 五、PI 标准返回格式

```typescript
{
  content: [
    { type: "text", text: string },      // 给模型看的文本
    // 或 type: "image", url: string
  ],
  details: {                             // 元数据，供后续工具或 Agent 上下文使用
    query: string,
    engine: string,
    // ... 具体字段
  },
}
```

---

## 六、session_start hook 规范（sidecar 模式）

```typescript
function setup{Service}(pi: ExtensionAPI): void {
  pi.on("session_start", async (_event, ctx) => {
    // §3 — 幂等探测
    try {
      await fetch(`${PROXY_URL}/health`, {
        signal: AbortSignal.timeout(3_000),
      });
      return; // 已在线，直接跳过
    } catch {
      // 未在线，尝试拉起
    }

    // §3 — 拉起命令
    try {
      pi.exec("bash", [
        "-c",
        `cd ${JSON.stringify(ctx.cwd)} && ` +
          `nohup setsid node --import tsx proxy/server.ts > /dev/null 2>&1 & ` +
          `echo "PID=$!"`,
      ], { timeout: 8_000 });
    } catch {
      // 启动失败，错误在实际调用时再抛
    }
  });
}
```

**为什么这样设计**：

| 设计点 | why |
|--------|-----|
| 幂等探测 | 每次 session_start 都探测，proxy 已在则直接返回，不重复拉起 |
| `pi.exec()` 继承父进程 env | API Key 不需要手动传递，proxy 读 `process.env` 即可 |
| `setsid` + `nohup` | 保证 proxy 真正后台常驻，不受终端挂断影响 |
| 启动失败空 catch | session_start 失败不影响主流程，真实错误在 execute 时抛 |

---

## 七、SKILL.md 规范

### 必须字段（缺一不可）

```yaml
---
name: my-skill                              # 小写字母/数字/连字符，不以-开头/结尾
description: "精确描述何时使用此 skill"      # 最长1024字符，缺失则静默丢弃
---
```

### name 校验规则

| 规则 | 合法 | 非法 |
|------|------|------|
| 字符集 | 小写字母、数字、连字符 | 大写、空格、特殊符号 |
| 首尾 | 不能以 `-` 开头/结尾 | `-skill`、`skill-` |
| 连续 | 不能出现 `--` | `data--analysis` |
| 长度 | ≤ 64 字符 | 超过 64 字符 |

### description 写法规范

```
✅ 好：Extracts text and tables from PDFs, fills PDF forms, and merges
     multiple PDFs. Use when working with PDF documents.

❌ 差：Helps with PDFs.
```

---

## 八、Shared Module 规范

```
extensions/utils/
├── html-parser.ts       ← 被 web-fetch.ts 单独调用
└── result-formatter.ts ← 被 web-search.ts + render.ts 共用
```

- shared module 只放**多个调用方共用的逻辑**
- 单工具私有逻辑不抽，直接内联在工具文件 §5
- shared module 的类型随模块导出，调用方 `import type`

---

## 九、index.ts 注册顺序

```typescript
export default function (pi: ExtensionAPI): void {
  registerProviders(pi);              // 1. 提供者（模型/API 配置）
  registerWebFetchTool(pi);           // 2. 基础工具
  setupWebSearch(pi);                 // 3. session_start hook
  registerWebSearchTool(pi);          // 4. 核心工具
  registerResultPresenterTool(pi);     // 5. 辅助工具
}
```

**原则**：基础设施 → 基础工具 → session_start hook → 核心工具 → 辅助工具

---

## 十、代码铁律

1. **写代码必须有对照** — 每写一行新代码，必须同时展示对应的 PI 原模板，指出差异点并说明原因
2. **不发明新模式** — PI 库里有什么结构，就严格复刻；没有的结构，不自创
3. **不单独拆文件** — 工具没有独立存在价值时，不单独占文件；合并入主工具文件 §3~§6
4. **§ 编号是功能块编号** — 不是固定数量，按需递增
5. **错误消息必须可操作** — 包含操作名称、超时时间、启动命令
6. **所有 API Key 不落文件** — 走 `process.env`，由父进程 pi 注入

---

## 十一、文件命名与目录规范

```
.p i/extensions/
├── index.ts                    # 入口
└── tools/
    ├── web-fetch.ts           # 官方工具
    └── web-search.ts          # 合并：web_search + result_presenter

.p i/extensions/utils/
├── html-parser.ts
└── result-formatter.ts

.p i/skills/
├── startup/
│   └── SKILL.md
├── web-search/
│   ├── SKILL.md
│   └── references/
│       ├── tavily.md
│       ├── exa.md
│       └── anysearch.md
├── result-presenter/
│   ├── SKILL.md
│   └── render.ts
├── search-workflow/
│   └── SKILL.md
└── search-summarizer/
    └── SKILL.md

proxy/
├── package.json
└── server.ts
```

---

*本文档随项目迭代更新，每次架构变更后同步修订。*

---

## 代码修改规范（铁律）

### architecture.mmd 同步规则

修改以下文件时，**必须同步更新** `docs/architecture.mmd`：

| 修改文件 | 触发条件 |
|---------|---------|
| `.pi/extensions/*.ts` | 任何修改 |
| `proxy/*.ts` | 任何修改 |
| `.pi/skills/*/SKILL.md` | 新增 / 删除 / 重大结构调整 |

**自动检查**：pre-commit hook 会检测上述文件是否被 staged，若 architecture.mmd 未同步更新，会提示确认。

**同步检查项**：
- 文件行数是否更新
- 新增模块/函数是否入图
- 删除模块/函数是否出图
- 数据流连接是否正确

### VERSION 管理

- **start.sh 启动**：自动 patch+1（0.1.0 → 0.1.1）
- **git commit**：pre-commit hook 自动 patch+1
- **手动编辑**：仅在发布新周期时使用（major/minor bump）
