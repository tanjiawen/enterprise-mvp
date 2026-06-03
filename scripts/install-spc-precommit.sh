#!/usr/bin/env bash
# install-spc-precommit.sh — 把 ND-SPC + SKILL pre-commit 检查装到 hook
# 实施 agent.md §3.3 三件套契约 P1/P2:
#   P1: 新增 .ts 必须配对 .spc
#   P2: 新增工具/扩展 .ts 必须配对 SKILL.md
# 两者由 git diff --staged 触发,只检本次改动的 .ts(避免每次全扫)
#
# 用法（在 enterprise-mvp 根目录）：
#   bash scripts/install-spc-precommit.sh
#
# 行为：
#   - 优先 .husky/pre-commit（如果 .husky/ 存在）
#   - 否则 .git/hooks/pre-commit（git 原生，无需 husky）
#   - 若目标文件已存在 → 不覆盖，打印需手动追加的片段
#   - 自动 chmod +x
#
# 退出码：
#   0 — 安装成功 / 已存在但提示合并
#   1 — .git 目录未找到

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

if [ ! -d "$ROOT/.git" ]; then
	echo "[X] 未找到 .git 目录。请在 git 仓库内运行。"
	exit 1
fi

# ── 选择 hook 安装位置 ──────────────────────────────────────────────
HOOK_DIR=""
HOOK_FILE=""
if [ -d "$ROOT/.husky" ]; then
	HOOK_DIR="$ROOT/.husky"
	HOOK_FILE="$HOOK_DIR/pre-commit"
	TARGET_DESC="husky (.husky/pre-commit)"
else
	HOOK_DIR="$ROOT/.git/hooks"
	HOOK_FILE="$HOOK_DIR/pre-commit"
	TARGET_DESC="git 原生 (.git/hooks/pre-commit)"
fi

# ── 三件套 pre-commit 检查片段（用 marker 包裹，便于以后定位/移除）──
# 实施 P1 (.ts ↔ .spc) + P2 (工具 .ts ↔ SKILL.md)
TRINITY_SNIPPET='
# >>> ND-SPC + SKILL pre-commit check (auto-managed, agent.md §3.3 P1/P2) >>>
ROOT_DIR="$(git rev-parse --show-toplevel)"
if [ -f "$ROOT_DIR/scripts/check-spc-pairs.sh" ]; then
    bash "$ROOT_DIR/scripts/check-spc-pairs.sh" --staged --strict
fi
if [ -f "$ROOT_DIR/scripts/check-skill-pairs.sh" ]; then
    bash "$ROOT_DIR/scripts/check-skill-pairs.sh" --staged --strict
fi
# <<< ND-SPC + SKILL pre-commit check <<<'

# ── 若已存在：不覆盖，提示手动合并 ──────────────────────────────────
if [ -f "$HOOK_FILE" ]; then
	echo "[!]  $HOOK_FILE 已存在，未覆盖。"
	echo "   目标位置：$TARGET_DESC"
	echo ""
	echo "   请在 hook 里追加以下片段（任意位置，建议放在最后）："
	echo "   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	echo "$TRINITY_SNIPPET" | sed 's/^/   /'
	echo "   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	echo ""
	echo "   已存在 hook 内容（前 20 行）："
	echo "   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	head -20 "$HOOK_FILE" | sed 's/^/   /'
	echo "   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	exit 0
fi

# ── 写入新 hook ────────────────────────────────────────────────────
cat > "$HOOK_FILE" <<EOF
#!/usr/bin/env bash
# $HOOK_FILE — ND-SPC + SKILL pre-commit check
# 自动生成于 install-spc-precommit.sh
# 规则：
#   P1 (SPC) : staged 的 .ts 必须配对 .spc
#   P2 (SKILL): staged 的工具 .ts 必须配对 SKILL.md
# 失败则 commit 被拒。
# 见 agent.md §3.3 三件套契约。

set -euo pipefail

$TRINITY_SNIPPET
EOF

chmod +x "$HOOK_FILE"
echo "[OK] 已安装 $TARGET_DESC"
echo "   每次 commit 会检查 staged 的:"
echo "     P1 — .ts <-> .spc 配对"
echo "     P2 — 工具/扩展 .ts <-> SKILL.md 配对"
