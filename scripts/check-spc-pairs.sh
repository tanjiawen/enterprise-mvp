#!/usr/bin/env bash
# check-spc-pairs.sh — 校验每个 .ts 是否有同名 .spc
#
# 用法：
#   ./scripts/check-spc-pairs.sh              # 警告模式（CI 友好，不阻断）
#   ./scripts/check-spc-pairs.sh --strict     # 严格模式（缺失则 exit 1）
#   ./scripts/check-spc-pairs.sh --changed    # 只检查 git 改动的 .ts（工作树 vs HEAD）
#   ./scripts/check-spc-pairs.sh --staged     # 只检查 git staged 的 .ts（pre-commit 用）
#
# 退出码：
#   0 — 所有 .ts 都有 .spc（或非 strict 模式仅有警告）
#   1 — strict 模式下有缺失

set -euo pipefail

# ── 定位 enterprise-mvp 根目录（脚本可能在被调用时 cwd 不固定）──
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

# ── 收集待检查的 .ts 文件 ─────────────────────────────────────────
if [ "$STAGED_ONLY" = "1" ]; then
	# pre-commit 场景：只看 staged 的 .ts（即将进 commit 的）
	if ! command -v git >/dev/null 2>&1; then
		echo "[!] git not found, --staged 无意义, falling back to all .ts" >&2
		MAP_FILES=$(find . -name "*.ts" \
			-not -path "*/node_modules/*" \
			-not -path "*/dist/*" \
			-not -path "*/.git/*" \
			-not -path "*/.DS_Store")
	else
		MAP_FILES=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null | grep '\.ts$' || true)
	fi
elif [ "$CHANGED_ONLY" = "1" ]; then
	# 工作树 vs HEAD：staged + unstaged
	if ! command -v git >/dev/null 2>&1; then
		echo "[!] git not found, falling back to all .ts" >&2
		MAP_FILES=$(find . -name "*.ts" \
			-not -path "*/node_modules/*" \
			-not -path "*/dist/*" \
			-not -path "*/.git/*" \
			-not -path "*/.DS_Store")
	else
		MAP_FILES=$(git diff --name-only --diff-filter=ACMR HEAD 2>/dev/null | grep '\.ts$' || true)
	fi
else
	MAP_FILES=$(find . -name "*.ts" \
		-not -path "*/node_modules/*" \
		-not -path "*/dist/*" \
		-not -path "*/.git/*" \
		-not -path "*/test/*" \
		-not -name "*.test.ts")
fi

# ── 校验每个 .ts 是否有同名 .spc ───────────────────────────────────
MISSING=()
TOTAL=0
for ts_file in $MAP_FILES; do
	# 跳过 .d.ts / *.test.ts / 测试目录
	case "$ts_file" in
		*.d.ts) continue ;;
		*.test.ts) continue ;;
	esac

	spc_file="${ts_file%.ts}.spc"
	TOTAL=$((TOTAL + 1))

	if [ ! -f "$spc_file" ]; then
		MISSING+=("$ts_file → $spc_file")
	fi
done

# ── 输出 ──────────────────────────────────────────────────────────
if [ ${#MISSING[@]} -eq 0 ]; then
	echo "[OK] spc-check: $TOTAL .ts files all paired with .spc"
	exit 0
fi

echo "[!]  spc-check: $TOTAL .ts files checked, ${#MISSING[@]} missing .spc:"
for m in "${MISSING[@]}"; do
	echo "   - $m"
done

if [ "$STRICT" = "1" ]; then
	echo "[X] spc-check: strict mode → exit 1"
	exit 1
fi

echo "   (warning only; rerun with --strict to enforce)"
exit 0
