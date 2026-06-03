# ND-SPC 规范 (Node Description Specification)

> 每一个 `.ts` 文件配一个同名 `.spc` 文件。
> 像工厂套件一样：标准格式 + 完整规格 + 可校验对齐。
> 让"代码做什么"和"代码怎么用"在文件级别就一目了然。

## 0. 命名约定

- 名称含义：**N**ode **D**escription **Spec**ification
- 文件对应：`foo.ts` ↔ `foo.spc`（同目录、同基名）
- 范围：本规范当前覆盖 enterprise-mvp 内所有 `.ts` 源文件
  - `proxy/*.ts`
  - `.pi/extensions/**/*.ts`
  - `feishu-bot/src/*.ts`
  - 未来新增的 `.ts` 强制要求

## 1. 文件结构

YAML frontmatter（机读）+ Markdown 主体（人读）。

```yaml
---
kind: nd-spc                   # 固定常量（供脚本识别）
spec-version: "1.0"            # 规范版本
source: <relative>.ts          # 对应的 TS 文件相对路径
module: <人类可读的模块名>      # 例: 飞书 WebSocket 入口
purpose: <一句话目的>          # 不超过 80 字符
status: stable | draft | deprecated
depends-on:                    # 外部依赖（import 列表 + 角色）
  - name (role)
depended-by:                   # 上层调用方
  - caller (how)
size-lines: <int>              # 源文件行数（脚本可自动检测）
last-reviewed: <YYYY-MM-DD>    # 上次人工复核日期
---
```

主体段（按需选择，但必含「概览 / 类型 / 常量 / 函数 / 匹配上层」）：

| 段落 | 必需 | 用途 |
|---|---|---|
| `# <name>.spc` | ✓ | 标题 |
| `## 概览` | ✓ | 一段话说清文件在哪个调用链中 |
| `## 类型契约` | ✓ | 所有 `interface` / `type` 声明 |
| `## 常量` | ✓ | 模块级常量 |
| `## 函数` | ✓ | 所有 exported 函数 + 关键内部函数 |
| `## 匹配上层` | ✓ | 谁会调这个文件、如何调、参数边界 |
| `## 全局副作用` | optional | 模块加载时的副作用（事件监听、process.on 等） |
| `## 启动入口` | optional | `main()` 流程 |
| `## 变更日志` | optional | 重要修改记录 |
| `## 待办` | optional | 已知问题或后续工作 |

## 2. 契约粒度

### 类型 / 接口

每个类型声明至少给出：
- **契约（contract）**：1-2 句话说什么
- **字段**：列表化
- **匹配关系（match）**：跟谁对接

### 函数

每个函数至少给出：
- **契约**：输入什么 → 输出什么
- **入参 / 出参**：完整签名
- **副作用**：IO、文件、网络、状态变更（如无则写"无"）
- **AbortSignal**：是否处理、如何处理（PI 强制；不处理需写明原因）
- **错误处理**：抛出 / 吞掉 / 降级
- **匹配上层**：被谁调用

### 常量

表格化：名称 / 值 / 用途。

## 3. PI 特有的必标项

PI 代码规范里有几项是强约束，函数契约里若涉及必须显式标出：

- **AbortSignal 传播**：async 函数必须接 `signal` 参数
- **判别联合 / 类型守卫**：标出 `kind` 字段
- **No enum / No namespace / No parameter properties**（erasableSyntaxOnly）
- **`as const satisfies readonly string[]`** 模式：标出"args 是不可变字符串字面量元组"
- **防御式可选链**：`child.stdout?.on(...)` 模式

## 4. 同步约束

- 改 TS 必改 SPC：签名、类型、副作用变化必须同步到 SPC 的"类型契约"或"函数"段
- 改 SPC 必读 TS：复核 SPC 的契约是否仍与实现匹配
- 预提交 hook 只检查"成对存在"（详见 §5），不强制字段完整性
- CI 不阻断编译，但 PR review 时 reviewer 应关注 SPC 是否同步

## 5. 预提交校验（手工 + 脚本）

### 5.1 校验脚本

`scripts/check-spc-pairs.sh` —— 检查每个 .ts 是否有同名 .spc。

```bash
./scripts/check-spc-pairs.sh              # 警告模式（CI 友好，不阻断）
./scripts/check-spc-pairs.sh --strict     # 严格模式（缺失则 exit 1）
./scripts/check-spc-pairs.sh --changed    # 只检查 git 改动的 .ts（工作树 vs HEAD）
./scripts/check-spc-pairs.sh --staged     # 只检查 git staged 的 .ts（pre-commit 用）
```

模式差异：
- `--changed`：工作树 vs HEAD，包含 staged + unstaged。适合"我改了什么"自查
- `--staged`：只看 staged。pre-commit hook 用这个——**只关心即将进 commit 的文件**

校验规则：
1. 排除 `node_modules/`、`dist/`、`.git/`、`.d.ts`
2. 对每个 `.ts`，检查同目录是否存在同名 `.spc`
3. 缺失 → 输出警告（默认不阻断；`--strict` 模式 exit 1）

输出示例：

```
✅ spc-check: 12 .ts files all paired with .spc
```

或：

```
⚠️  spc-check: 13 .ts files checked, 1 missing .spc:
   - .pi/extensions/foo.ts → .pi/extensions/foo.spc
   (warning only; rerun with --strict to enforce)
```

### 5.2 npm 脚本

`package.json` 已注册：

```jsonc
"check:spc":         "bash scripts/check-spc-pairs.sh",
"check:spc:strict":  "bash scripts/check-spc-pairs.sh --strict",
"check:spc:changed": "bash scripts/check-spc-pairs.sh --changed",
"check:spc:staged":  "bash scripts/check-spc-pairs.sh --staged",
"check:all":         "npm run check && npm run check:spc"
```

### 5.3 pre-commit hook

`scripts/install-spc-precommit.sh` —— 一键安装：

```bash
bash scripts/install-spc-precommit.sh
```

行为：
1. **检测** `.husky/` 目录是否存在
   - 存在 → 装到 `.husky/pre-commit`（husky 风格）
   - 不存在 → 装到 `.git/hooks/pre-commit`（git 原生，零依赖）
2. **如果目标 hook 已存在** → 不覆盖，打印"请手动追加以下片段"+ 已存在 hook 的前 20 行
3. 自动 `chmod +x`

hook 每次 commit 时跑 `check-spc-pairs.sh --staged --strict`，只校验本次即将进 commit 的 .ts：

```bash
# hook 内嵌的 ND-SPC 片段
if [ -f "$PROJECT_ROOT/scripts/check-spc-pairs.sh" ]; then
    bash "$PROJECT_ROOT/scripts/check-spc-pairs.sh" --staged --strict
fi
```

若 pre-commit 已有内容（如 VERSION 自增、architecture.mmd 提醒），按以下顺序合并：
1. **VERSION 自增**（若存在）
2. **ND-SPC 配对检查**（新增，硬规则：缺失 → exit 1 阻断 commit）
3. **architecture.mmd 提醒**（若存在，软规则：交互询问）

硬检查放前、软提示放后——避免被交互卡住前就先失败。

## 6. 写 SPC 的步骤

1. 读一遍 `.ts` 文件，列出所有 exported 类型、常量、函数
2. 填 frontmatter（脚本可自动填 `size-lines`）
3. 按"概览 → 类型 → 常量 → 函数 → 匹配上层"顺序写主体
4. 复杂模块加"全局副作用" / "启动入口"
5. 改 TS 后回头看对应 SPC 段，必要时更新

## 7. 范例

参见：[`feishu-bot/src/server.spc`](../feishu-bot/src/server.spc)

## 8. 变更日志

- 2026-06-03：v1.0 初版。基于 enterprise-mvp 当前 4 个子项目实际代码抽象。
- 2026-06-03：补充 §5 实际工具链（`check-spc-pairs.sh` / `install-spc-precommit.sh` / npm 脚本）。
- 2026-06-03：`check-spc-pairs.sh` 新增 `--staged` 模式（只查 staged 的 .ts，给 pre-commit hook 用）。
- 2026-06-03：`install-spc-precommit.sh` 升级为「husky 优先 / git 原生兜底」双模安装，hook 已存在时不覆盖、提示手动合并。
- 2026-06-03：pre-commit hook 已在 `.git/hooks/pre-commit` 装好，ND-SPC 检查插在 VERSION 自增与 architecture.mmd 提示之间。
