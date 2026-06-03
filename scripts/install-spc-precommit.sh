#!/usr/bin/env bash
# install-spc-precommit.sh — 把 ND-SPC pre-commit 检查装到 hook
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
	echo "❌ 未找到 .git 目录。请在 git 仓库内运行。"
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

# ── ND-SPC 检查片段（用 marker 包裹，便于以后定位/移除）──────────────
SPC_SNIPPET='
# >>> ND-SPC pre-commit check (auto-managed) >>>
# 校验 staged 的 .ts 是否都有同名 .spc
ROOT_DIR="$(git rev-parse --show-toplevel)"
if [ -f "$ROOT_DIR/scripts/check-spc-pairs.sh" ]; then
    bash "$ROOT_DIR/scripts/check-spc-pairs.sh" --staged --strict
fi
# <<< ND-SPC pre-commit check <<<'

# ── 若已存在：不覆盖，提示手动合并 ──────────────────────────────────
if [ -f "$HOOK_FILE" ]; then
	echo "⚠️  $HOOK_FILE 已存在，未覆盖。"
	echo "   目标位置：$TARGET_DESC"
	echo ""
	echo "   请在 hook 里追加以下片段（任意位置，建议放在最后）："
	echo "   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	echo "$SPC_SNIPPET" | sed 's/^/   /'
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
# $HOOK_FILE — ND-SPC pre-commit check
# 自动生成于 install-spc-precommit.sh
# 规则：staged 的 .ts 必须配对 .spc，否则 commit 失败

set -euo pipefail

$SPC_SNIPPET
EOF

chmod +x "$HOOK_FILE"
echo "✅ 已安装 $TARGET_DESC"
echo "   每次 commit 会检查 staged 的 .ts 是否都有 .spc"
