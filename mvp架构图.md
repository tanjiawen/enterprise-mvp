┌─────────────────────────────────────────────────────────────────────┐
│                         🔵 用户层                                     │
│              飞书用户发文本 / 发图片(单聊 / 群聊)                     │
└─────────────────────────────┬───────────────────────────────────────┘
                              │ Feishu WebSocket 长连接 (lark.WSClient)
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│       🟡 Feishu Bot (print mode, 每条消息 spawn 一个 pi 进程)        │
│                                                                     │
│  ┌─ feishu-bot/src/server.ts (326 行) ─────────────────────────┐ │
│  │  Types: FeishuImMessageV1 (interface)                       │ │
│  │         + ParsedFeishuEvent (type, 辨别联合)                │ │
│  │  parseEvent(data: unknown) → {kind:"text"|"image"} | null   │ │
│  │    ├─ text  → runChain.then(handle(chatId, text, [], sig))  │ │
│  │    └─ image → downloadImage() → handle(prompt, [path], sig) │ │
│  │  sendMsg(chatId, text, signal)                              │ │
│  │    → feishu.im.message.create(text payload)                 │ │
│  │  downloadImage(messageId, fileKey, signal)                 │ │
│  │    → feishu.im.messageResource.get → writeFile              │ │
│  │    → /tmp/feishu-bot/{uuid}.img (PI 嗅探 MIME)              │ │
│  │  handle() finally → cleanupImages() (best-effort unlink)    │ │
│  │  AbortController + SIGTERM/SIGINT → 优雅关停                 │ │
│  │  lark.EventDispatcher("im.message.receive_v1")              │ │
│  │  runChain: 串行队列 (避免日志交错 + API 限流)                │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ feishu-bot/src/pi-cli.ts (147 行) ─────────────────────────┐ │
│  │  runPi(prompt, images: readonly string[], signal)           │ │
│  │    spawn("node", [PI_BIN, "-p", prompt,                      │ │
│  │          --provider, --model, --extension×4, @image...])    │ │
│  │    args: as const satisfies readonly string[]               │ │
│  │  AbortSignal: addEventListener + child.kill()               │ │
│  │  timeout 180_000ms → child.kill() + reject                  │ │
│  │  收集 stdout/stderr → resolve | reject                      │ │
│  │  settled-flag 防止多次 settle / 监听器泄漏                    │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ 启动方式 ──────────────────────────────────────────────────┐ │
│  │  start.sh: npx tsc → node dist/server.js (screen 持久)     │ │
│  │  日志: enterprise-mvp/logs/feishu.log (>> 追加)            │ │
│  └──────────────────────────────────────────────────────────────┘ │
└──────┬──────────────────────────┬─────────────────────────────────────┘
       │ (image 二进制下载)         │ (text 响应回发)
       ▼                           ▼
┌──────────────────┐    ┌────────────────────────────────────────────┐
│ Feishu 云端      │    │ 飞书 chat                                  │
│ image_key →     │    │  message.text → 用户                        │
│  image binary   │    │                                            │
└──────────────────┘    └────────────────────────────────────────────┘

       (per turn: spawn "node PI_BIN -p ... @image ..." )
┌──────┴──────────────────────────────────────────────────────────────┐
│      🟢 pi subprocess (print mode, 一次性, 跑完即退)                 │
│      node /Volumes/.../pi-enterprise/.../dist/cli.js -p "..."        │
│                                                                     │
│  ┌─ .pi/extensions/ (启动时 --extension ×4 全部加载) ───────────┐ │
│  │  providers.ts (48行)                                         │ │
│  │    registerProvider("minimax-cn", M2.7 + M3)                  │ │
│  │    M3: input=[text,image] · 1M context · reasoning           │ │
│  │  query.ts (526行)                                            │ │
│  │    registerTool("query", {analyze | search | URL})           │ │
│  │    session_start → proxy auto-start (nc -z 127.0.0.1:3047)   │ │
│  │    setActiveTools(["query", "fetch"])                        │ │
│  │    analyze: 意图分类 + 关键词优化 (不触网)                    │ │
│  │    search:  fetch(PROXY_URL + "/search/cross")               │ │
│  │  fetch.ts (183行)                                            │ │
│  │    registerTool("fetch", {通用 URL 抓取 + HTML 解析})        │ │
│  │  read-image.ts (104行)                                       │ │
│  │    registerTool("mvp_image_read", {本地图片读取})             │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ LLM 推理 (MiniMax-M3, 多模态) ────────────────────────────┐ │
│  │  input:  text + @image (PI 自动嗅探文件 MIME)              │ │
│  │  output: text (stdout, text mode)                            │ │
│  │  contextWindow: 1,000,000 · maxTokens: 131,072              │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ query 工具的三种调用模式 ─────────────────────────────────┐ │
│  │  mode=auto    → URL 抓取 / 文字分析(默认)                   │ │
│  │  mode=analyze → 意图分类 + 关键词优化(不触发搜索)            │ │
│  │  mode=search  → POST proxy /search/cross → 三引擎聚合       │ │
│  │  硬性上限 SEARCHES_PER_BATCH=3 (FIX-B2: 话题切换重置)       │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ .pi/skills/ (已注册, 当前不自动路由) ─────────────────────┐ │
│  │  feishu-bot · image-read · query · result-presenter         │ │
│  │  search-summarizer · search-workflow · startup · web-search │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  stdout (text mode): 助手响应文本                                    │
│  exit code: 0=成功  1=errorMessage 已写入 stderr                    │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ (query 工具 → POST /search/cross)
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                  🟢 proxy 搜索服务 (screen 持久)                    │
│                     proxy/server.ts (1025 行)                        │
│                                                                     │
│  ┌─ 三引擎搜索函数 ──────────────────────────────────────────────┐ │
│  │  searchTavily()    searchExa()     searchAnysearch()         │ │
│  │  超时12s            超时15s           超时8s                    │ │
│  │  language=auto      学术/技术        匿名降级401→匿名       │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ 聚合逻辑 ────────────────────────────────────────────────────┐ │
│  │  crossSearch() → mergeAndScore() → scoreResults()           │ │
│  │  URL去重 · 跨引擎共识计算 · firm/supported/unique 三级分类   │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ HTTP 端端 ───────────────────────────────────────────────────┐ │
│  │  POST /search/cross  · /search/{tavily|exa|anysearch}        │ │
│  │  GET  /health · /stats · /cache/clear · /logs                │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ trusted-domains.ts (290 行) ────────────────────────────────┐ │
│  │  TRUSTED_DOMAINS Set (Tier 1-8 白名单)                     │ │
│  │  ├─ 学术: scholar.google.com arxiv.org pubmed...             │ │
│  │  ├─ 通讯社: reuters.com ap.org wsj.com nytimes.com...        │ │
│  │  ├─ 科技: theverge.com techcrunch.com...                     │ │
│  │  └─ 中文媒体: 163.com sina.com.cn toutiao.com eastmoney.com  │ │
│  │     + 新华网 澎湃新闻 东方财富...                             │ │
│  │  getAuthorityScore() → O(1) 权威分 5~10                    │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                                                                     │
│  ┌─ 持久化日志 ─────────────────────────────────────────────────┐ │
│  │  enterprise-mvp/logs/proxy.log (start.sh 2>&1 追加)         │ │
│  │  + 内部 JSONL 请求日志(内部路径)                              │ │
│  └───────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                  🔴 外部依赖                                          │
│                                                                     │
│  🌐 Tavily API                tvly-dev-UZsSq-...                    │
│  🌐 Exa API                   ed8cc6c8-...                          │
│  🌐 AnySearch API (匿名兜底)                                        │
│  🤖 minimax-cn / MiniMax-M3  (1M context, 多模态, reasoning)         │
│  🔑 ~/.env · ~/.pi/agent/auth.json                                  │
│     MINIMAX_CN_API_KEY · TAVILY_API_KEY · EXA_API_KEY              │
│  🖥️ screen session: enterprise-mvp-{feishu|proxy} (持久)            │
│  📁 /tmp/feishu-bot/{uuid}.img (图片中转, handle finally 清理)      │
│  📜 启动脚本: start.sh (120行) · stop.sh (14行)                      │
│     加载 .env → 杀旧进程 → screen 拉起 proxy → tsc → 拉起 feishu   │
└─────────────────────────────────────────────────────────────────────┘


════════════════════════════════════════════════════════════════════════
  对比上一版(2026-06-03 之前): 主要变化
════════════════════════════════════════════════════════════════════════

  ❌ 移除:                                        ✅ 新增 / 替代:
  ─────────────────────────────────────────────────────────────────────
  RPC 模式 (常驻 PI 进程 + JSONL 协议)            print 模式 (每条消息一个子进程)
  SessionManager (chatId → piSessionId 映射)     无状态,无映射
  LarkChannel 注入工具 hack                        --extension flag 加载
  RPC 命令: set_model / prompt 异步握手            直接 spawn,等子进程退出
  复杂的 buffer + agent_end Promise 状态机          单 stdout 收完即结束
  5min 安全超时 via Promise.race                  180s setTimeout + child.kill
  单 SessionManager 失败会卡全局 RPC 循环          一个子进程挂掉只影响本条消息
  ~250 行的 rpc-client.ts                          ~147 行的 pi-cli.ts (含图片支持)
  feishu-bot: 5 文件 (server/session/types/       feishu-bot: 2 文件 (server.ts +
              formatter/rpc-client)                pi-cli.ts)
  providers 扩展只注册 provider                    4 个扩展全部加载 (providers +
                                                  query/fetch/read-image)
  feishu 不支持图片 (msg.message_type !==          多模态: 飞书 image → 飞书 CDN
   "text" 直接 return)                              下载 → /tmp/.../uuid.img →

                                                  PI @file arg → M3 多模态输入
  M2.7 (text-only)                                M3 (text + image, 1M context)
