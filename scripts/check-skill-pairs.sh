#!/usr/bin/env bash
# check-skill-pairs.sh — 校验每个 SKILL.md 是否有对应的实现 .ts
#(防 SKILL.md 描述"幽灵工具")
#
# 用法：
#   ./scripts/check-skill-pairs.sh              # 警告模式（CI 友好,不阻断）
#   ./scripts/check-skill-pairs.sh --strict     # 严格模式（缺失则 exit 1）
#   ./scripts/check-skill-pairs.sh --changed    # 只检查 git 改动的 SKILL.md
#   ./scripts/check-skill-pairs.sh --staged     # 只检查 git staged 的 SKILL.md
#
# 配对规则（按优先级）：
#   1. 同目录有同 basename .ts
#      (e.g. .pi/skills/result-presenter/render.ts 配  result-presenter/SKILL.md)
#   2. SKILL.md frontmatter `references:` 指向 .ts
#      (e.g. references: ../extensions/query.ts 配  query/SKILL.md)
#   3. SKILL.md frontmatter `documentation-only: true` → 纯文档型 skill,跳过
#      (e.g. startup / web-search / search-workflow)
#   4. 都不满足 → MISSING
#
# 退出码：
#   0 — 所有 SKILL.md 都有实现（或非 strict 模式仅有警告）
#   1 — strict 模式下有缺失

set -euo pipefail

# ── 定位 enterprise-mvp 根目录 ──
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$SCRIPT_DIR")"

STRICT=0
CHANGED_ONLY=0
STAGED_ONLY=0
for arg in "$@"; do
	case "$arg" in
		--strict) STRICT=1 ;;
		--changed) CHANGED_ONLY=1 ;;
		--staged) STAGED_ONLY=1 ;;
		*) echo "Unknown arg: $arg" >&2; exit 2 ;;
	esac
done

cd "$ROOT"

# ── 收集待检查的 SKILL.md ─────────────────────────────────────────
if [ "$STAGED_ONLY" = "1" ]; then
	if ! command -v git >/dev/null 2>&1; then
		echo "⚠ git not found, --staged 无意义, falling back to all SKILL.md" >&2
		MAP_FILES=$(find ./.pi/skills -name "SKILL.md" \
			-not -path "*/node_modules/*" \
			-not -path "*/.git/*")
	else
		MAP_FILES=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null | grep 'SKILL\.md$' || true)
	fi
elif [ "$CHANGED_ONLY" = "1" ]; then
	if ! command -v git >/dev/null 2>&1; then
		echo "⚠ git not found, falling back to all SKILL.md" >&2
		MAP_FILES=$(find ./.pi/skills -name "SKILL.md" \
			-not -path "*/node_modules/*" \
			-not -path "*/.git/*")
	else
		MAP_FILES=$(git diff --name-only --diff-filter=ACMR HEAD 2>/dev/null | grep 'SKILL\.md$' || true)
	fi
else
	MAP_FILES=$(find ./.pi/skills -name "SKILL.md" \
		-not -path "*/node_modules/*" \
		-not -path "*/.git/*")
fi

# ── 校验每个 SKILL.md 是否有实现 ────────────────────────────────
MISSING=()
TOTAL=0
for skill_file in $MAP_FILES; do
	TOTAL=$((TOTAL + 1))

	# 解析 frontmatter (--- 之间的内容)
	frontmatter=$(awk '/^---$/{c++; next} c==1' "$skill_file")

	# 规则 3: documentation-only: true → 纯文档,跳过
	if echo "$frontmatter" | grep -qE '^documentation-only:\s*true'; then
		continue
	fi

	# 规则 2: references: <path> → 检查文件存在
	ref=$(echo "$frontmatter" | sed -nE 's/^references:\s*(.+)$/\1/p' | head -1 | tr -d '"' | tr -d "'" | xargs)
	if [ -n "$ref" ]; then
		# 路径解析：先相对 SKILL.md 所在目录,失败再相对项目根
		skill_dir=$(dirname "$skill_file")
		if [ -f "${skill_dir}/${ref}" ]; then
			continue
		elif [ -f "$ROOT/${ref}" ]; then
			continue
		else
			MISSING+=("$skill_file → references 指向不存在: ${skill_dir}/${ref} 或 \$ROOT/${ref}")
			continue
		fi
	fi

	# 规则 1: 同目录有任一 .ts（不要求同名,允许 e.g. SKILL.md 配 render.ts）
	skill_dir=$(dirname "$skill_file")
	if compgen -G "${skill_dir}/*.ts" > /dev/null; then
		continue
	fi

	# 都不满足 → 缺失
	MISSING+=("$skill_file → 同目录无 .ts 且 frontmatter 缺 references:/documentation-only:")
done

# ── 输出 ──────────────────────────────────────────────────────────
if [ ${#MISSING[@]} -eq 0 ]; then
	echo "✅ skill-check: $TOTAL SKILL.md files all paired with implementation"
	exit 0
fi

echo "⚠️  skill-check: $TOTAL SKILL.md files checked, ${#MISSING[@]} missing implementation:"
for m in "${MISSING[@]}"; do
	echo "   - $m"
done

if [ "$STRICT" = "1" ]; then
	echo "❌ skill-check: strict mode → exit 1"
	exit 1
fi

echo "   (warning only; rerun with --strict to enforce)"
echo "   Hint: add 'references: ../extensions/<name>.ts' or 'documentation-only: true' to SKILL.md frontmatter"
exit 0
