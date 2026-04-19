#!/bin/bash
# ============================================================
# Rednote Growth Agent - 一键启动
# ============================================================

set -e

# ── 配置 ──
CDP_PORT=${CDP_PORT:-9222}
CHROME_PROFILE="$HOME/.rednote-chrome"  # 持久化 profile，保留登录态
BB_DAEMON_PORT=19824

echo "🚀 Rednote Growth Agent 启动中..."
echo ""

# 1. 启动 Chrome（持久化 profile）
echo "1/4 检查 Chrome CDP (port $CDP_PORT)..."
if curl -s "http://127.0.0.1:$CDP_PORT/json/version" > /dev/null 2>&1; then
  echo "  ✅ Chrome 已运行 (port $CDP_PORT)"
else
  echo "  ⚠️  Chrome 未运行，正在启动..."
  echo "  📁 Profile: $CHROME_PROFILE"
  /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
    --remote-debugging-port="$CDP_PORT" \
    --user-data-dir="$CHROME_PROFILE" &
  sleep 3
  if curl -s "http://127.0.0.1:$CDP_PORT/json/version" > /dev/null 2>&1; then
    echo "  ✅ Chrome 启动成功"
  else
    echo "  ❌ Chrome 启动失败。请手动启动："
    echo "     /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=$CDP_PORT --user-data-dir=\"$CHROME_PROFILE\" &"
    exit 1
  fi
fi

echo ""
echo "  💡 提示: Chrome 使用持久化 profile，登录态（小红书、Google 等）会自动保留。"
echo "     如需手动打开该 Chrome，运行："
echo "     /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=$CDP_PORT --user-data-dir=\"$CHROME_PROFILE\""

# 2. 启动 bb-browser daemon 
echo ""
echo "2/4 启动 bb-browser daemon..."
if command -v bb-browser &> /dev/null; then
  BB_BIN="bb-browser"
elif [ -f "$PWD/.global-npm/bin/bb-browser" ]; then
  BB_BIN="$PWD/.global-npm/bin/bb-browser"
elif [ -f "$PWD/node_modules/.bin/bb-browser" ]; then
  BB_BIN="$PWD/node_modules/.bin/bb-browser"
else
  echo "  ❌ bb-browser 未安装"
  exit 1
fi
echo "  使用: $BB_BIN"

# 检查 daemon 是否已运行
if curl -s "http://127.0.0.1:$BB_DAEMON_PORT/" > /dev/null 2>&1; then
  echo "  ✅ daemon 已在运行"
else
  BB_HOME="$HOME/.bb-browser" $BB_BIN daemon --cdp-host 127.0.0.1 --cdp-port "$CDP_PORT" &
  sleep 2
  echo "  ✅ daemon 已启动 (连接 Chrome port $CDP_PORT)"
fi

# 3. 启动 API Server
echo ""
echo "3/4 启动 API Server..."
export BB_BROWSER_BIN="$BB_BIN"
npx tsx watch apps/server/src/index.ts &
API_PID=$!
sleep 2
echo "  ✅ API Server: http://127.0.0.1:3001"

# 4. 启动 Web UI
echo ""
echo "4/4 启动 Web UI..."
cd apps/web && npx vite --host 0.0.0.0 &
WEB_PID=$!
sleep 2
echo "  ✅ Web UI: http://localhost:5173"
cd ../..

echo ""
echo "╔════════════════════════════════════════════════╗"
echo "║  🎉 全部服务已启动                             ║"
echo "║                                                ║"
echo "║  Web UI:    http://localhost:5173               ║"
echo "║  API:       http://127.0.0.1:3001              ║"
echo "║  Chrome:    http://127.0.0.1:$CDP_PORT              ║"
echo "║                                                ║"
echo "║  📦 数据持久化: SQLite (data/rednote.db)        ║"
echo "║  🔐 Chrome Profile: ~/.rednote-chrome          ║"
echo "║  → 登录态（小红书/Google）重启后自动保留         ║"
echo "║                                                ║"
echo "║  按 Ctrl+C 停止所有服务                         ║"
echo "╚════════════════════════════════════════════════╝"

# 等待退出信号
trap "kill $API_PID $WEB_PID 2>/dev/null; exit" INT TERM
wait
