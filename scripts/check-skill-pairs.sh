#!/usr/bin/env bash
# check-skill-pairs.sh — 校验 SKILL.md ↔ .ts 双向配对
#(防 SKILL.md 描述"幽灵工具" + 防 .ts 工具无 SKILL.md)
#
# 用法：
#   ./scripts/check-skill-pairs.sh              # 警告模式（CI 友好,不阻断）
#   ./scripts/check-skill-pairs.sh --strict     # 严格模式（缺失则 exit 1）
#   ./scripts/check-skill-pairs.sh --changed    # 只检查 git 改动的文件
#   ./scripts/check-skill-pairs.sh --staged     # 只检查 git staged 的文件（pre-commit 用）
#
# 配对规则(实施 agent.md §3.3 P2):
#   A 方向(以 SKILL.md 为锚):
#     1. 同目录有任一 .ts(如 .pi/skills/result-presenter/render.ts)
#     2. SKILL.md frontmatter `references:` 指向 .ts
#     3. SKILL.md frontmatter `documentation-only: true` → 跳过
#     4. 都不满足 → MISSING
#   B 方向(以 .ts 工具为锚,仅 --staged/--changed 模式生效):
#     - .pi/extensions/<name>.ts → 期望 .pi/skills/<name>/SKILL.md
#     - .pi/skills/<name>/*.ts   → 期望 .pi/skills/<name>/SKILL.md(同目录)
#     - 其他路径不要求 SKILL.md
#
# 退出码：
#   0 — 全部配对(或非 strict 模式仅有警告)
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
		echo "[!] git not found, --staged 无意义, falling back to all SKILL.md" >&2
		MAP_FILES=$(find ./.pi/skills -name "SKILL.md" \
			-not -path "*/node_modules/*" \
			-not -path "*/.git/*")
	else
		MAP_FILES=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null | grep 'SKILL\.md$' || true)
	fi
elif [ "$CHANGED_ONLY" = "1" ]; then
	if ! command -v git >/dev/null 2>&1; then
		echo "[!] git not found, falling back to all SKILL.md" >&2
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

# ── B 段(.ts → SKILL.md 反向检查,仅 --staged/--changed 生效)─────
# 实施 agent.md §3.3 P2:加 .ts 工具不加 SKILL.md 必须被拦
# 只在增量模式跑;全量模式(npm run check:skill) 已有 A 段覆盖
if [ "$STAGED_ONLY" = "1" ] || [ "$CHANGED_ONLY" = "1" ]; then
	if command -v git >/dev/null 2>&1; then
		if [ "$STAGED_ONLY" = "1" ]; then
			TS_FILES=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null | grep '\.ts$' | grep -v '\.test\.ts$' || true)
		else
			TS_FILES=$(git diff --name-only --diff-filter=ACMR HEAD 2>/dev/null | grep '\.ts$' | grep -v '\.test\.ts$' || true)
		fi

		for ts_file in $TS_FILES; do
			case "$ts_file" in
				.pi/extensions/*.ts)
					# 工具类扩展:期望 .pi/skills/<basename>/SKILL.md
					skill_name=$(basename "$ts_file" .ts)
					expected=".pi/skills/${skill_name}/SKILL.md"
					if [ ! -f "$expected" ]; then
						MISSING+=("$ts_file → 缺 SKILL.md: $expected (P2)")
						TOTAL=$((TOTAL + 1))
					fi
					;;
				.pi/skills/*/*.ts)
					# skill 自带实现:SKILL.md 应在同目录
					expected="$(dirname "$ts_file")/SKILL.md"
					if [ ! -f "$expected" ]; then
						MISSING+=("$ts_file → 缺 SKILL.md: $expected (P2)")
						TOTAL=$((TOTAL + 1))
					fi
					;;
				*)
					# feishu-bot/、proxy/、test/ 等不要求 SKILL.md
					;;
			esac
		done
	fi
fi

# ── 输出 ──────────────────────────────────────────────────────────
if [ ${#MISSING[@]} -eq 0 ]; then
	echo "[OK] skill-check: $TOTAL SKILL.md files all paired with implementation"
	exit 0
fi

echo "[!]  skill-check: $TOTAL SKILL.md files checked, ${#MISSING[@]} missing implementation:"
for m in "${MISSING[@]}"; do
	echo "   - $m"
done

if [ "$STRICT" = "1" ]; then
	echo "[X] skill-check: strict mode → exit 1"
	exit 1
fi

echo "   (warning only; rerun with --strict to enforce)"
echo "   Hint: add 'references: ../extensions/<name>.ts' or 'documentation-only: true' to SKILL.md frontmatter"
exit 0
