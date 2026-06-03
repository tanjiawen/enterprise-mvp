#!/bin/bash
# ==============================================================================
# enterprise-mvp 启动脚本
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROXY_DIR="$SCRIPT_DIR/proxy"
FEISHU_DIR="$SCRIPT_DIR/feishu-bot"
PROXY_SCREEN="enterprise-mvp-proxy"
FEISHU_SCREEN="enterprise-mvp-feishu"
ENV_FILE="$HOME/.env"
PROJECT_ENV="$SCRIPT_DIR/.env"
FEISHU_ENV="$FEISHU_DIR/.env"
VERSION_FILE="$SCRIPT_DIR/VERSION"
LOG_DIR="$SCRIPT_DIR/logs"

# ── 版本号递增 ─────────────────────────────────────────────────────────────
increment_version() {
    local version="$1"
    local major minor patch
    IFS='.' read -r major minor patch <<< "$version"
    patch=$((patch + 1))
    echo "${major}.${minor}.${patch}"
}

if [[ -f "$VERSION_FILE" ]]; then
    old_version=$(cat "$VERSION_FILE" | tr -d '[:space:]')
    new_version=$(increment_version "$old_version")
    echo "$new_version" > "$VERSION_FILE"
    echo "$old_version → $new_version"
else
    new_version="0.0.1"
    echo "$new_version" > "$VERSION_FILE"
fi
VERSION="$new_version"

# ── 加载 .env（按优先级）────────────────────────────────────────────────
load_env() {
    local file="$1"
    if [[ -f "$file" ]]; then
        set -a
        source "$file"
        set +a
    fi
}

load_env "$ENV_FILE"        # ~/.env
load_env "$PROJECT_ENV"      # enterprise-mvp/.env
load_env "$FEISHU_ENV"      # feishu-bot/.env

# ── 启动横幅 ────────────────────────────────────────────────────────────────
echo ""
echo "╔═══════════════════════════════════════════════════════════╗"
echo "║  enterprise-mvp  v$VERSION"
echo "╚═══════════════════════════════════════════════════════════╝"
echo ""

# ── 停止旧服务（多保险：screen → pid 文件 → pgrep 模式 → lsof 端口 → 二次强杀）──
# 单层失败不阻断下一层；任何"以为杀干净了其实没杀干净"的情况都靠最后
# 的二次校验 + 二次强杀兜底。
echo "⚙️  停止旧服务..."

# 1. 优雅退出 screen session（screen 没了也能继续）
screen -S "$PROXY_SCREEN" -X quit > /dev/null 2>&1 || true
screen -S "$FEISHU_SCREEN" -X quit > /dev/null 2>&1 || true

# 2. 读 pid 文件强杀（处理"screen 没了但 node 还在"的孤儿）
for pid_file in /tmp/enterprise-mvp-proxy.pid /tmp/enterprise-mvp-feishu.pid; do
    if [[ -f "$pid_file" ]]; then
        pid=$(cat "$pid_file" 2>/dev/null) || true
        if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
            kill -9 "$pid" 2>/dev/null || true
        fi
    fi
    rm -f "$pid_file"
done

# 3. 按命令行模式强杀（处理 pid 文件丢失 / 被改名的孤儿）
#    飞书 bot 的特征路径：feishu-bot/dist/server.js
#    proxy 的特征路径：proxy/server.ts（tsx/esm 加载的）
kill_pattern() {
    local pattern="$1" label="$2"
    local pids
    pids=$(pgrep -f "$pattern" 2>/dev/null) || pids=""
    if [[ -n "$pids" ]]; then
        echo "  → 杀 $label: PIDs=$pids"
        echo "$pids" | xargs kill -9 2>/dev/null || true
    fi
}
kill_pattern "feishu-bot/dist/server\.js" "飞书 bot"
kill_pattern "tsx/esm.*server\.ts" "proxy"

# 4. 按端口兜底（处理"既不在 screen 也匹配不到模式"的极端孤儿）
lsof -ti :3047 2>/dev/null | xargs kill -9 2>/dev/null || true
lsof -ti :3048 2>/dev/null | xargs kill -9 2>/dev/null || true

# 5. 二次校验 + 二次强杀。任何一层漏了都靠这步兜底。
sleep 0.5
remaining=""
for pattern in "feishu-bot/dist/server\.js" "tsx/esm.*server\.ts"; do
    rpids=$(pgrep -f "$pattern" 2>/dev/null) || rpids=""
    [[ -n "$rpids" ]] && remaining="$remaining $rpids"
done
if [[ -n "$remaining" ]]; then
    echo "⚠️  仍有残留进程 PIDs=$remaining，二次强杀"
    echo "$remaining" | xargs kill -9 2>/dev/null || true
    sleep 0.5
fi
# 最终确认（两个 pgrep 用换行拼到 final，多个 PIDs 用空格分隔）
final=$( { pgrep -f "feishu-bot/dist/server\.js" 2>/dev/null; pgrep -f "tsx/esm.*server\.ts" 2>/dev/null; } | tr '\n' ' ' | sed 's/ $//' )
if [[ -n "$final" ]]; then
    echo "❌ 仍有进程存活无法清理: $final，请手动检查"
    exit 1
fi

# ── 准备日志目录 ────────────────────────────────────────────────────────────
mkdir -p "$LOG_DIR"

# ── LLM 健康检查（proxy 启动前）───────────────────────────────────────────
# 真实 API ping：HEAD 到 baseUrl，能连上就算通；env var 单独检查。
KEY_MARK=$([ -n "${MINIMAX_CN_API_KEY:-}" ] && echo "✅" || echo "❌")
PING=$(curl -sS -o /dev/null -w "%{http_code} %{time_total}s" --max-time 5 \
    -X HEAD "https://api.minimaxi.com/anthropic/v1/messages" 2>/dev/null || true)
# 服务端对 HEAD 返回 404 时可能关闭连接不规范，curl 退出码非 0 但已写出格式串。
# `|| true` 让命令替换整体一定返回 0，避免 set -e 误杀。
# 然后用"输出是否为空"区分真坏（curl 没产出）和假坏（curl 写完被关连接）。
[ -z "$PING" ] && PING="unreachable"
echo "🤖 LLM: provider=minimax-cn model=MiniMax-M3 apiKey=$KEY_MARK ping=$PING"

# ── 启动 proxy ──────────────────────────────────────────────────────────────
echo "🚀 启动 proxy..."
screen -dmS "$PROXY_SCREEN" bash -c "
    cd '$PROXY_DIR'
    exec node --import tsx/esm server.ts >> '$LOG_DIR/proxy.log' 2>&1
"

for i in $(seq 1 30); do
    if lsof -ti :3047 > /dev/null 2>&1; then break; fi
    sleep 0.5
done

if ! lsof -ti :3047 > /dev/null 2>&1; then
    echo "❌ proxy 启动失败"
    exit 1
fi
echo "✅ proxy 就绪 (3047)"

# ── 引擎健康检查（proxy 就绪后，curl /health）─────────────────────────────
HEALTH_JSON=$(curl -fsS --max-time 5 http://127.0.0.1:3047/health 2>/dev/null)
if [ $? -eq 0 ] && [ -n "$HEALTH_JSON" ]; then
    ENGINES=$(echo "$HEALTH_JSON" | python3 -c "
import json, sys
d = json.load(sys.stdin)
parts = [f\"{e}={d.get(e, {}).get('status', '?')}\" for e in ['tavily', 'exa', 'anysearch']]
parts.append(f\"overall={d.get('overall', '?')}\")
print(' '.join(parts))
")
    echo "🔍 引擎: $ENGINES"
else
    echo "🔍 引擎: ❌ /health 端点不可达"
fi

# ── 启动飞书 Bot ───────────────────────────────────────────────────────────
if [[ -n "$FEISHU_APP_ID" && -n "$FEISHU_APP_SECRET" ]]; then
    echo "🚀 启动飞书 Bot..."
    echo "🔨 清理 dist/ 并重新编译 feishu-bot/src → dist ..."
    # 每次启动都 rm -rf dist，确保 .ts 删除/重命名后的旧 .js 不会残留，
    # bot 跑的一定是最新源码编出来的产物（而非上次的旧 dist/）。
    rm -rf "$FEISHU_DIR/dist"
    (cd "$FEISHU_DIR" && npx tsc) || { echo "❌ feishu-bot 编译失败"; exit 1; }
    # 对话上下文目录（运行时由 conversation.append 兜底 mkdir，
    # 这里显式创建是为了早失败——路径不可写时立刻能看到）。
    mkdir -p "$FEISHU_DIR/data/conversations"
    screen -dmS "$FEISHU_SCREEN" bash -c "
        cd '$FEISHU_DIR'
        exec node dist/server.js >> '$LOG_DIR/feishu.log' 2>&1
    "
    # 等待飞书 Bot 日志出现"就绪"关键字（WSClient 无本地端口）
    echo "⏳ 等待飞书 Bot 就绪..."
    for i in $(seq 1 60); do
      if grep -q "Feishu WS connected" "$LOG_DIR/feishu.log" 2>/dev/null; then
        echo "✅ 飞书 Bot 就绪 (WS 长连接)"
        echo "   日志: tail -f $LOG_DIR/feishu.log"
        break
      fi
      sleep 0.5
    done
    if ! grep -q "Feishu WS connected" "$LOG_DIR/feishu.log" 2>/dev/null; then
      echo "⚠️  飞书 Bot 启动失败，查看日志: tail -f $LOG_DIR/feishu.log"
    fi
else
    echo "⚠️  飞书 Bot 未配置（跳过）"
fi

echo ""
echo "✅ 启动完成"
echo "   proxy:   http://localhost:3047"
[[ -n "$FEISHU_APP_ID" ]] && echo "   feishu:  http://localhost:3048"
echo "   关闭:    ./stop.sh"
