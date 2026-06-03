/**
 * html-parser — 深度文章解析器
 *
 * §1  — 常量
 * §2  — 工具函数（decode、normalize）
 * §3  — 元数据提取（title、description、date、author）
 * §4  — 文章主体提取（content extraction）
 * §5  — 内容清洗（cleanArticleContent）
 * §6  — 统一入口（parseArticle）
 */

// ============================================================================
// §1 — 常量
// ============================================================================

const MAX_CONTENT_CHARS = 4000; // 单篇文章最大字符数
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

// ============================================================================
// §2 — 工具函数
// ============================================================================

function decodeHtmlEntities(text: string): string {
	return text
		.replace(/&nbsp;/gi, " ")
		.replace(/&emsp;/gi, "  ")
		.replace(/&ensp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/g, "'")
		.replace(/&#151;/g, "—")
		.replace(/&#(\d+);/g, (_: string, num: string) => String.fromCharCode(parseInt(num, 10)))
		.replace(/&#x([0-9a-fA-F]+);/g, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

// ============================================================================
// §3 — 元数据提取
// ============================================================================

export function extractTitle(html: string): string {
	let match = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	return "";
}

export function extractDescription(html: string): string {
	let match = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	match = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
	if (match) return decodeHtmlEntities(match[1].trim());

	return "";
}

/**
 * 提取文章发布日期（优先从 meta 标签，fallback 到 html 内容）
 */
export function extractPublishDate(html: string): string {
	// JSON-LD
	const jsonldMatch = html.match(/"datePublished"\s*:\s*"([^"]+)"/i);
	if (jsonldMatch) return jsonldMatch[1].substring(0, 10);

	// Open Graph
	const ogMatch = html.match(/<meta[^>]+property=["'](?:article:)?published_time["'][^>]+content=["']([^"']+)["']/i);
	if (ogMatch) return ogMatch[1].substring(0, 10);

	// meta name
	const metaMatch = html.match(
		/<meta[^>]+name=["'](?:publishdate|date|article:published_time)["'][^>]+content=["']([^"']+)["']/i,
	);
	if (metaMatch) return metaMatch[1].substring(0, 10);

	// 通用时间格式（2026-06-01 / 2026年6月1日）
	const dateMatch = html.match(/(?:20\d{2}[-/年]\d{1,2}[-/月]\d{1,2}日?)/);
	if (dateMatch) return dateMatch[0];

	return "";
}

export function extractAuthor(html: string): string {
	const match = html.match(
		/<meta[^>]+(?:name|property)=["'](?:author|article:author)["'][^>]+content=["']([^"']+)["']/i,
	);
	if (match) return decodeHtmlEntities(match[1].trim());
	return "";
}

// ============================================================================
// §4 — 文章主体提取
// ============================================================================

/**
 * 判断是否为 JS 渲染页面（SPA）
 */
export function detectSPA(html: string): boolean {
	const rawText = html
		.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();

	if (rawText.length < 500) return true;

	const hasReact = /data-reactroot|data-rtypeof|__PRELOADED_STATE__|__INITIAL_STATE__/i.test(html);
	const hasNextJS = /__NEXT_DATA__|_next\/static/i.test(html);
	const hasVue = /data-v-[a-z0-9]{8}/i.test(html);
	const hasAngular = /ng-app|ng-version/i.test(html);

	const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
	const bodyText = bodyMatch
		? bodyMatch[1]
				.replace(/<[^>]+>/g, " ")
				.replace(/\s+/g, " ")
				.trim()
		: "";

	return (hasReact || hasNextJS || hasVue || hasAngular) && bodyText.length < 200;
}

/**
 * 核心内容提取策略（从易到难，逐层尝试）
 *
 * 策略 1：标准语义标签（article / main / role="main"）
 * 策略 2：常见 CMS 内容区 class/id（article-content / post-content / entry-content 等）
 * 策略 3：最大正文块 heuristic（取 <body> 中文字密度最高的 <div>）
 * 策略 4：fallback 到 <body>
 */
function extractBody(html: string): string {
	// ── 移除干扰元素 ────────────────────────────────────────
	const clean = html
		.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi, "")
		.replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "")
		.replace(/<header[^>]*>[\s\S]*?<\/header>/gi, "")
		.replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "")
		.replace(/<aside[^>]*>[\s\S]*?<\/aside>/gi, "");

	// ── 策略 1：语义标签 ──────────────────────────────────
	const articleMatch = clean.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
	if (articleMatch && articleMatch[1].replace(/<[^>]+>/g, "").trim().length > 100) {
		return articleMatch[1];
	}

	const mainMatch = clean.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
	if (mainMatch && mainMatch[1].replace(/<[^>]+>/g, "").trim().length > 100) {
		return mainMatch[1];
	}

	// role="main"
	const roleMain = clean.match(/<[^>]+role=["']main["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
	if (roleMain && roleMain[1].replace(/<[^>]+>/g, "").trim().length > 100) {
		return roleMain[1];
	}

	// ── 策略 2：CMS class/id ─────────────────────────────
	const cmsPatterns = [
		/id=["']article[-_]?(?:content|body|text)/i,
		/class=["'][^"']*(?:article|post|entry)[-_]?(?:content|body|text)[^"']*"/i,
		/id=["']content["']/i,
		/class=["'][^"']*content[^"']*"/i,
		/id=["']main[-_]?content/i,
	];

	for (const pat of cmsPatterns) {
		const m = clean.match(new RegExp(`<[^>]+${pat}[^>]*>([\\s\\S]*?)<\\/[^>]+>`, "i"));
		if (m && m[1].replace(/<[^>]+>/g, "").trim().length > 100) {
			return m[1];
		}
	}

	// ── 策略 3：最大正文块 ────────────────────────────────
	const divMatches = [...clean.matchAll(/<div[^>]*>([\s\S]*?)<\/div>/gi)];
	if (divMatches.length > 0) {
		let best = { text: "", content: "" };
		for (const m of divMatches) {
			const textLen = m[1].replace(/<[^>]+>/g, "").trim().length;
			const tagRatio = (m[1].match(/<[^>]+>/g) || []).length;
			// 跳过标签密集（很可能是导航/布局 div）
			if (tagRatio > 0 && textLen / tagRatio > 5) {
				if (textLen > best.text.length) {
					best = { text: m[1].replace(/<[^>]+>/g, "").trim(), content: m[1] };
				}
			}
		}
		if (best.content && best.text.length > 100) {
			return best.content;
		}
	}

	// ── 策略 4：body ─────────────────────────────────────
	const bodyMatch = clean.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
	return bodyMatch?.[1] ?? clean;
}

// ============================================================================
// §5 — 内容清洗（去除站点头部噪音，保留正文）
// ============================================================================

/**
 * 清洗后的文章内容：
 *   - 移除所有剩余 HTML 标签
 *   - 解码 HTML 实体
 *   - 移除站点头部/导航噪音段落
 *   - 合并多余空行，保留段落结构
 *   - 截断到 MAX_CONTENT_CHARS
 */
export function cleanArticleContent(htmlBody: string): string {
	// 转文本：优先保留段落结构
	let text = htmlBody
		// <p> 转为换行
		.replace(/<p[^>]*>/gi, "\n\n")
		.replace(/<\/p>/gi, "")
		// <div> 通常是块级元素，也转为换行
		.replace(/<div[^>]*>/gi, "\n")
		.replace(/<\/div>/gi, "")
		// <br> 换行
		.replace(/<br\s*\/?>/gi, "\n")
		// 移除剩余 HTML 标签
		.replace(/<[^>]+>/g, " ");

	text = decodeHtmlEntities(text);

	// ── 移除站点头部噪音段落 ────────────────────────────────
	// Markdown 导航（### 新闻、## 体育 等）
	text = text.replace(
		/[#*]+\s*(?:新闻|体育|娱乐|财经|汽车|科技|时尚|手机|数码|房产|家居|教育|军事|游戏|旅游|健康|美食|女人|视频)\s*$/gim,
		"",
	);
	text = text.replace(/(?:^|\n)\s*(?:快速导航)[^\n]*/g, "");

	// 分享/二维码段落
	text = text.replace(/(?:^|\n)\s*(?:用微信扫码|扫码二维码|分享至|好友和朋友圈|转发|收藏)[^\n]*/g, "");

	// 免责声明
	text = text.replace(/(?:^|\n)\s*(?:免责声明|股市有风险)[^\n]*/g, "");

	// 站点头部（网易彩票首页、导航词重复等）
	text = text.replace(/(?:^|\n)\s*(?:网易彩票)\s*(?:网易彩票首页)?/g, "");

	// 通用底部版权/备案
	text = text.replace(/(?:^|\n)\s*(?:Copyright|版权所有|京ICP备|沪ICP备)[^\n]*/gi, "");

	// 合并多余空白和空行（但保留段落换行）
	text = text
		.replace(/\n{3,}/g, "\n\n")
		.replace(/[ \t]{2,}/g, " ")
		.trim();

	// 截断
	if (text.length > MAX_CONTENT_CHARS) {
		const truncated = text.substring(0, MAX_CONTENT_CHARS);
		// 尽量在段落边界截断（最后一个句号或换行前）
		const lastPeriod = Math.max(truncated.lastIndexOf("。"), truncated.lastIndexOf("."), truncated.lastIndexOf("\n"));
		text =
			(lastPeriod > MAX_CONTENT_CHARS - 200 ? truncated.substring(0, lastPeriod + 1) : truncated) +
			"\n\n[内容已截断，原文较长]";
	}

	return text;
}

// ============================================================================
// §6 — 统一入口
// ============================================================================

export interface ParseResult {
	title: string;
	description: string;
	author: string;
	publishDate: string;
	content: string;
	isSPA: boolean;
	hostname: string;
}

/**
 * 清理 snippet 中的噪音（与 proxy/server.ts 中的逻辑保持一致）
 */

export function parseArticle(html: string, url: string): ParseResult {
	const hostname = (() => {
		try {
			return new URL(url).hostname;
		} catch {
			return "";
		}
	})();

	// ── 最终后处理：全局高频段落过滤 ──────────────────────
	// 典型图集页问题：同一正文段落随每张图片重复出现 N 次（频率=N=图片数量）
	// 策略：将内容按段落拆分，统计频率，过滤频率>2 且长度>25 的段落（正文重复段落）
	//       保留：①出现<=2次的内容 ②短描述句（≤25字，如场景描述）
	//       过滤：正文段落重复>2次、摄字句重复>1次
	let rawContent = cleanArticleContent(extractBody(html));
	const paraFreq = new Map<string, number>();
	const paras = rawContent.split(/\n/);
	for (const p of paras) {
		const t = p.trim();
		if (!t) continue;
		paraFreq.set(t, (paraFreq.get(t) || 0) + 1);
	}
	const keptHighFreq = new Set<string>(); // 保留的首条高频正文
	const dedupedParas = paras.filter((p) => {
		const t = p.trim();
		if (!t) return true; // 保留空行
		const cnt = paraFreq.get(t) || 1;
		// 高频正文段落（出现>=3次且>20字）：保留第一条，其余过滤
		// 图集页典型：同一开场白出现22次；保留第一条（有价值），去掉重复
		if (cnt >= 3 && t.length > 20) {
			if (!keptHighFreq.has(t)) {
				keptHighFreq.add(t);
				return true; // 保留第一条
			}
			return false; // 后续重复 → 过滤
		}
		// 摄字句（新华社记者 XXX 摄）→ 直接过滤（不论频率）
		if (/^新华社记者/.test(t)) return false;
		// "摄 " + 人名类 → 过滤
		if (/^摄\s/.test(t)) return false;
		// 纯标点 → 过滤
		if (/^[。.!?,，、；：""''（）【】《》-]+$/.test(t)) return false;
		return true;
	});
	rawContent = dedupedParas
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	return {
		title: extractTitle(html),
		description: extractDescription(html),
		author: extractAuthor(html),
		publishDate: extractPublishDate(html),
		content: rawContent,
		isSPA: detectSPA(html),
		hostname,
	};
}

export { MAX_CONTENT_CHARS, MAX_RESPONSE_BYTES };
