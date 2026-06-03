/**
 * fetch tool — 深度文章抓取（用于搜索后的深度整合）
 *
 * 工作流程：
 *   Stage 1 — query 工具（三引擎并行搜索 → 两阶段结果）
 *   Stage 2 — fetch 工具（逐篇抓取完整文章 → 结构化摘要）
 *   Stage 3 — LLM 综合推理（基于 Stage 1 + Stage 2 → 输出整合报告）
 *
 * §1  — 常量
 * §2  — 类型
 * §3  — 核心逻辑（fetchArticle）
 * §4  — 工具注册（fetch）
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parseArticle } from "./utils/html-parser.ts";

// ============================================================================
// §1 — 常量
// ============================================================================

const FETCH_TIMEOUT_MS = 15_000;

const DEFAULT_HEADERS: Record<string, string> = {
	"User-Agent":
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
	"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

// ============================================================================
// §3 — 核心逻辑
// ============================================================================

interface FetchResult {
	title: string;
	source: string;
	publishDate: string;
	url: string;
	isSPA: boolean;
	content: string;
	author: string;
}

/**
 * 抓取单篇文章并解析
 */
async function fetchArticle(url: string): Promise<FetchResult> {
	let response: Response;

	try {
		const controller = new AbortController();
		const tid = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
		response = await fetch(url, { headers: DEFAULT_HEADERS, signal: controller.signal });
		clearTimeout(tid);
	} catch (err) {
		if (err instanceof Error && err.name === "AbortError") {
			throw new Error(`抓取超时（${FETCH_TIMEOUT_MS / 1000}s）：${url}`);
		}
		throw new Error(`网络请求失败：${err instanceof Error ? err.message : String(err)}`);
	}

	if (!response.ok) {
		throw new Error(`HTTP ${response.status} ${response.statusText}：${url}`);
	}

	const ct = response.headers.get("content-type") ?? "";
	if (!ct.includes("text/html")) {
		throw new Error(`非 HTML 页面（${ct}），当前工具仅支持 HTML`);
	}

	const html = await response.text();
	const parsed = parseArticle(html, url);

	return {
		title: parsed.title || "（无标题）",
		source: parsed.hostname || new URL(url).hostname,
		publishDate: parsed.publishDate || "（日期未知）",
		url,
		isSPA: parsed.isSPA,
		content: parsed.content,
		author: parsed.author || "（作者未知）",
	};
}

/**
 * 将抓取结果格式化为 markdown（供 LLM 阅读和整合）
 */
function renderArticleAsMarkdown(article: FetchResult): string {
	const lines: string[] = [];

	lines.push(`## ${article.title}`);
	lines.push("");
	lines.push(
		`**来源**：${article.source}  **发布日期**：${article.publishDate}${article.author !== "（作者未知）" ? `  **作者**：${article.author}` : ""}`,
	);
	lines.push(`**链接**：${article.url}`);

	if (article.isSPA) {
		lines.push("[!] JS 渲染页面，内容可能不完整");
	}

	lines.push("");
	lines.push("---");
	lines.push("");
	lines.push(article.content);

	lines.push("");
	lines.push(`---`);
	lines.push(`*来源：${article.source} | ${article.publishDate} | ${article.url}*`);

	return lines.join("\n");
}

// ============================================================================
// §4 — 工具注册
// ============================================================================

export default function (pi: ExtensionAPI): void {
	pi.registerTool({
		name: "fetch",
		label: "抓取",
		description:
			"深度文章抓取工具。根据 URL 抓取完整页面内容，解析标题、发布日期、作者、正文，输出结构化 markdown。\n" +
			"适用于：搜索结果出来后，需要深入阅读某篇文章全文时使用。",

		promptSnippet: "fetch: 抓取指定 URL 的完整文章内容（用于深度阅读）",

		promptGuidelines: [
			"Search results → read Stage 1 per-engine results → identify most relevant URLs",
			"Then use fetch to get full article content from those URLs",
			"fetch一次只抓一篇文章，需要抓多篇请多次调用",
			"先搜索（query）→ 再抓取（fetch）→ 最后整合输出报告",
			"Never dump raw HTML — always structured article output",
		],

		parameters: {
			type: "object",
			properties: {
				url: {
					type: "string",
					description: "要抓取的完整 URL（必须包含 https:// 或 http://）",
				},
				ref: {
					type: "string",
					description: "可选：这篇文章在搜索结果中的索引或标题，用于在输出中标注来源",
				},
			},
			required: ["url"],
		},

		async execute(
			_toolCallId: string,
			params: { url: string; ref?: string },
			_signal: AbortSignal | undefined,
			_onUpdate: unknown,
			_ctx: ExtensionContext,
		): Promise<{ content: { type: "text"; text: string }[]; details: unknown }> {
			const { url, ref } = params;

			const article = await fetchArticle(url.trim());
			const markdown = renderArticleAsMarkdown(article);

			const label = ref ? `（来源：${ref}）` : "";
			const header = ref ? `**抓取完成** ${label} — ${article.title}\n` : `**抓取完成** — ${article.title}\n`;

			return {
				content: [{ type: "text", text: header + markdown }],
				details: {
					type: "article_fetch",
					url,
					title: article.title,
					publishDate: article.publishDate,
					source: article.source,
				},
			};
		},
	});

	// 注册活跃工具
	pi.on("session_start", () => {
		const current = pi.getActiveTools();
		if (!current.includes("fetch")) {
			pi.setActiveTools([...current, "fetch"]);
		}
	});
}
