/**
 * ============================================================================
 * MVP 版本 - 企业 AI 助手主扩展入口 (单文件版)
 * ============================================================================
 *
 * 核心理念：零侵入
 * - 不修改 pi 源代码
 * - 仅使用 pi 公开的 ExtensionAPI
 *
 * ============================================================================
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI): void {
  // 1. 注册 MiniMax CN 模型
  pi.registerProvider("minimax-cn", {
    name: "MiniMax CN",
    baseUrl: "https://api.minimaxi.com/anthropic",
    apiKey: "$MINIMAX_CN_API_KEY",
    api: "anthropic-messages",
    models: [
      {
        id: "MiniMax-M2.7",
        name: "MiniMax M2.7",
        reasoning: true,
        input: ["text"],
        contextWindow: 204800,
        maxTokens: 131072,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });

  // 2. 注册网页获取工具
  pi.registerTool({
    name: "web_fetch",
    label: "网页获取",
    description:
      "获取指定 URL 的网页内容。用于查询实时信息、新闻、技术文档等。\n" +
      "返回网页标题、描述和主要内容（已去除 HTML 标签）。\n" +
      "注意：JS 渲染页面（如腾讯新闻、新浪微博）可能无法正确获取。\n" +
      "推荐使用：技术文档、API 文档、静态博客等。",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "要获取的网页 URL（推荐静态页面）",
        },
        prompt: {
          type: "string",
          description: "从网页中提取信息的指令（可选）",
        },
      },
      required: ["url"],
    },
    async execute(
      _toolCallId: string,
      params: { url: string; prompt?: string },
      _signal: AbortSignal | undefined,
      _onUpdate: (update: unknown) => void,
      _ctx: unknown
    ): Promise<{ content: { type: "text"; text: string }[]; details: unknown }> {
      const { url } = params;

      // 验证 URL
      try {
        new URL(url);
      } catch {
        throw new Error("无效的 URL 格式");
      }

      // 获取网页内容
      let response: Response;
      try {
        response = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          },
        });
      } catch (error) {
        throw new Error(`网络请求失败: ${error instanceof Error ? error.message : String(error)}`);
      }

      if (!response.ok) {
        throw new Error(`网页获取失败: HTTP ${response.status} ${response.statusText}`);
      }

      const html = await response.text();
      const title = extractTitle(html);
      const description = extractDescription(html);
      const content = extractMainContent(html);

      // 检测是否为 JS 渲染页面
      const isLikelySPA = detectSPA(html);
      const spaWarning = isLikelySPA
        ? "\n\n⚠️ 注意：检测到这可能是 JS 渲染页面，内容可能不完整。建议直接粘贴页面内容或使用其他数据源。"
        : "";

      const result = [
        `## ${title || "无标题"}`,
        description ? `📝 ${description}` : "",
        `\n📎 来源: ${url}`,
        "",
        content,
        spaWarning,
      ]
        .filter((s) => s.trim())
        .join("\n");

      return {
        content: [{ type: "text", text: result }],
        details: { title, description, url, isLikelySPA },
      };
    },
  });

  // 3. 注入系统提示词
  pi.on("before_agent_start", async (event, _ctx) => {
    return {
      systemPrompt: event.systemPrompt + "\n\n" + getSystemPrompt(),
    };
  });

  // 4. 会话开始提示
  pi.on("session_start", async (_event, ctx) => {
    if (ctx.hasUI) {
      ctx.ui.setStatus("enterprise", "企业助手已加载");
      ctx.ui.notify("已启用 MiniMax M2.7 (国内版)", "info");
    }
  });
}

// ============================================================================
// 辅助函数
// ============================================================================

function extractTitle(html: string): string {
  // 优先从 <title> 标签提取
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch) {
    return decodeHtmlEntities(titleMatch[1].trim());
  }
  // 其次从 <h1> 标签提取
  const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1Match) {
    return decodeHtmlEntities(h1Match[1].trim());
  }
  return "";
}

/**
 * 从 meta 标签提取描述
 */
function extractDescription(html: string): string {
  // OG description
  const ogMatch = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
  if (ogMatch) return ogMatch[1];

  // meta description
  const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
  if (descMatch) return descMatch[1];

  // meta description (alternate order)
  const altMatch = html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
  if (altMatch) return altMatch[1];

  return "";
}

/**
 * 检测是否为 JS 渲染页面 (SPA)
 */
function detectSPA(html: string): boolean {
  // 如果 HTML 很短且没有太多文本内容，可能是 SPA
  const textLength = html.replace(/<[^>]+>/g, "").replace(/\s+/g, "").length;
  if (textLength < 500) return true;

  // 如果有大量 JS 框架特征但缺少实际内容
  const hasAngular = html.includes("ng-app") || html.includes("ng-version");
  const hasReact = html.includes("data-reactroot") || html.includes("data-rtypeof");
  const hasVue = html.includes("data-v-");
  const hasAppRoot = /id=["']app["']|class=["'][^"']*app[^"']*["']/i.test(html);

  // 如果有大量 JS 但 body 里内容很少
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const bodyText = bodyMatch
    ? bodyMatch[1].replace(/<[^>]+>/g, "").replace(/\s+/g, "").length
    : 0;

  return (hasAngular || hasReact || hasVue) && bodyText < 200;
}

function extractMainContent(html: string): string {
  let text = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<[^>]+>/g, " ");
  text = decodeHtmlEntities(text);
  text = text.replace(/\s+/g, " ").trim();
  const MAX_LENGTH = 8000;
  if (text.length > MAX_LENGTH) {
    text = text.slice(0, MAX_LENGTH) + "\n\n[内容已截断]";
  }
  return text;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_: string, num: string) => String.fromCharCode(parseInt(num, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function getSystemPrompt(): string {
  return `
## 企业助手角色
你是一个专业的企业级 AI 助手。

## 核心能力
1. **长上下文理解**: 支持百万 token，可以处理长文档、完整代码库
2. **实时信息获取**: 可以通过 web_fetch 工具获取网页内容
3. **持续对话记忆**: 保持完整的对话历史和上下文

## 支持的模型
- **MiniMax M2.7**: 支持 200K token 上下文，性价比高

## 使用技巧
- 长文档分析：直接粘贴内容或提供 URL
- 实时查询：使用 web_fetch 工具获取最新信息

## 响应风格
- 保持专业、简洁的回复风格
- 对于复杂问题，提供分步骤说明
`;
}
