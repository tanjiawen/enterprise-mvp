---
kind: nd-spc
spec-version: "1.0"
source: snippet-cleaner.ts
module: 搜索摘要清洗工具
purpose: 把引擎返回的脏 snippet 清洗为干净文本，过滤站点头部/导航/版权/分享块等噪音
status: stable
depends-on: []
depended-by:
  - "proxy/server.ts (searchTavily 调用 cleanSnippet 清洗 Tavily content)"
size-lines: 102
last-reviewed: "2026-06-03"
---

# snippet-cleaner.spc

## 概览

snippet 清洗管线：HTML 实体解码 → 标签移除 → 噪音行过滤 → 噪音块替换 → Markdown 残留清理 → 顶栏关键词清理 → 空白合并 → 噪音判别。
8 个步骤串行；每步独立可关。
**通用工具**——所有引擎都可受益（目前仅 Tavily 实际使用，因其 content 字段脏；Exa/AnySearch 内容较干净）。

## 类型契约

无（纯函数模块）。

## 常量

| 名称 | 用途 |
|---|---|
| `NOISE_LINE_PREFIXES` | 13 个正则，匹配"行首含噪音关键词"的整行（如"登录|注册|搜索"、"36kr 顶栏"、"免责声明"等） |
| `NAV_BLOCK_PATTERNS` | 3 个正则，匹配"登录 + 搜索块"、"新浪/搜狐/网易 + 登录/注册"等站内导航块 |

## 函数

### cleanSnippet(raw: string): string
**契约**：8 步清洗管线。
**入参**：`raw` — 引擎返回的原始 snippet（含 HTML 实体、标签、噪音）
**出参**：清洗后的文本；判为噪音时返回空字符串
**副作用**：无（纯字符串变换）
**匹配上层**：被 `proxy/server.ts` 的 `searchTavily` 调用，处理 Tavily `content` 字段。

#### 8 步管线

1. **HTML 实体解码**：`&nbsp; &amp; &lt; &gt; &quot; &#39; &#NNN; &#xHH;` → 对应字符
2. **移除 HTML 标签**：`<[^>]+>` → 空格
3. **行级噪音过滤**：剔除"全标点"、"纯数字短行"、"匹配 NOISE_LINE_PREFIXES 的行"
4. **块级噪音替换**：`NAV_BLOCK_PATTERNS` 命中 → 空格
5. **Markdown 残留清理**：`^#+\s*` / `\*+[_*/]+` → 空
6. **顶栏关键词清理**：行末/行首的"新闻/体育/娱乐/财经/..."等站点大类词
7. **空白合并**：`\s{2,}` → 单空格；`\n{3,}` → 双换行
8. **噪音判别**：调用 `isMostlyNoise`；为噪音时返回 `""`

### isMostlyNoise(text: string): boolean
**契约**：判别文本是否主要是噪音。
**入参**：`text` — 清洗后的文本
**出参**：`true`（是噪音）/ `false`（是有效内容）
**阈值**：去空白后字符数 < 100 **且** 有效字符占比 < 30%
**匹配上层**：被 `cleanSnippet` 第 8 步调用。

## 全局副作用

无（纯函数模块）。

## 匹配上层

- **proxy/server.ts searchTavily**：`cleanSnippet(r.content)` 清洗 Tavily 返回的 content
- **Exa / AnySearch**：未调用，因两者返回内容本身较干净

## 变更日志

- 2026-06-03：ND-SPC v1.0 初版

## 待办

- 噪音关键词列表是"硬编码"，新站点上线时需手动加 pattern；可考虑改为配置文件
