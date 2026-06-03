#!/bin/bash
# ==============================================================================
# enterprise-mvp 停止脚本（多保险清场，与 start.sh 停止段同款逻辑）
# ==============================================================================
# 用途：杀掉 proxy + 飞书 bot 的所有进程，确保下次启动系统干干净净。
# 可重复执行（idempotent）——没有服务运行时也不会报错。
#
# 杀进程分 5 层（每层失败都进下一层）：
#   1. screen -X quit                优雅退出
#   2. /tmp/*.pid 文件读取并 kill    处理"screen 没了但 node 还在"的孤儿
#   3. pgrep 按命令行模式强杀        处理 pid 文件丢失 / 改名 / 拼写漂移
#   4. lsof 按端口兜底               处理"既不在 screen 也匹配不到模式"
#   5. 二次校验 + 二次强杀           任何一层漏了都靠这步兜底
# 最终若仍有进程存活 → 打印 PIDs 后 exit 1，不静默成功。
# ==============================================================================

set -u  # 注意：不用 set -e——本脚本要容忍各层失败，继续往下走

PROXY_SCREEN="enterprise-mvp-proxy"
FEISHU_SCREEN="enterprise-mvp-feishu"
PID_FILES=(/tmp/enterprise-mvp-proxy.pid /tmp/enterprise-mvp-feishu.pid)
PROXY_PATTERN='tsx/esm.*server\.ts'
FEISHU_PATTERN='feishu-bot/dist/server\.js'
PORTS=(3047 3048)

# 工具函数
kill_pids() {
    local pids="$1" label="$2"
    if [[ -n "$pids" ]]; then
        echo "  → 杀 $label: PIDs=$pids"
        echo "$pids" | xargs kill -9 2>/dev/null || true
    fi
}

# 把多个 pgrep 的输出拼成一个空格分隔的字符串
collect_pids() {
    { pgrep -f "$FEISHU_PATTERN" 2>/dev/null; pgrep -f "$PROXY_PATTERN" 2>/dev/null; } | tr '\n' ' ' | sed 's/ $//'
}

echo "🛑 停止 enterprise-mvp..."

# ── 1. 优雅退出 screen session ─────────────────────────────────────────────
screen -S "$PROXY_SCREEN"  -X quit > /dev/null 2>&1 || true
screen -S "$FEISHU_SCREEN" -X quit > /dev/null 2>&1 || true

# ── 2. 读 pid 文件强杀（孤儿兜底）────────────────────────────────────────
for pid_file in "${PID_FILES[@]}"; do
    if [[ -f "$pid_file" ]]; then
        pid=$(cat "$pid_file" 2>/dev/null) || true
        if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
            kill -9 "$pid" 2>/dev/null || true
        fi
    fi
    rm -f "$pid_file"
done

# ── 3. 按命令行模式强杀（pid 文件丢失 / 改名兜底）─────────────────────
kill_pids "$(pgrep -f "$FEISHU_PATTERN" 2>/dev/null)" "飞书 bot"
kill_pids "$(pgrep -f "$PROXY_PATTERN"  2>/dev/null)" "proxy"

# ── 4. 按端口强杀（极端兜底）────────────────────────────────────────────
for port in "${PORTS[@]}"; do
    pids=$(lsof -ti :"$port" 2>/dev/null) || pids=""
    kill_pids "$pids" "端口 $port 占用者"
done

# ── 5. 二次校验 + 二次强杀（任何一层漏了都兜底）─────────────────────
sleep 0.5
remaining=$(collect_pids)
if [[ -n "$remaining" ]]; then
    echo "⚠️  仍有残留进程 PIDs=$remaining，二次强杀"
    kill_pids "$remaining" "残留"
    sleep 0.5
fi

# ── 最终确认 ─────────────────────────────────────────────────────────────
final=$(collect_pids)
if [[ -n "$final" ]]; then
    echo "❌ 仍有进程存活无法清理: $final，请手动检查"
    exit 1
fi

echo "✅ 所有 enterprise-mvp 进程已停止（proxy + feishu + 端口 3047/3048）"
