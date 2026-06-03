/**
 * snippet-cleaner — 搜索摘要清洗工具（各引擎通用）
 *
 * §1 — cleanSnippet
 * §2 — isMostlyNoise（噪音判别）
 */

/** 噪音关键词列表（匹配任意行，全行或行首出现即过滤整行） */
const NOISE_LINE_PREFIXES: Array<RegExp> = [
	/^[\s\S]*(?:登录|注册|搜索|搜索\s*$)/m, // 顶栏按钮
	/^[\s\S]*(?:媒体品牌|企业服务|投资人|创业者)/m, // 36kr 顶栏
	/^[\s\S]*(?:政府服务|创投平台|AI测评)/m,
	/^[\s\S]*(?:网易新闻|新浪新闻|搜狐新闻)/m,
	/^[\s\S]*(?:扫码|二维码|分享至|好友和朋友圈|转发|收藏)/m,
	/^[\s\S]*(?:免责声明|股市有风险|投资需谨慎)/m,
	/^[\s\S]*(?:快速导航)/m,
	/^[\s\S]*(?:Copyright|版权所有|京ICP备|沪ICP备)/m,
	/^[\s\S]*(?:网易彩票|网易彩票首页)/m,
	/^[\s\S]*(?:Author:|Published:|更新时间|责任编辑)/m,
	/^[\s\S]*(?:上一篇|下一篇|相关推荐|热门推荐)/m,
	/^[\s\S]*(?:新浪财经|新浪体育|新浪科技)/m,
	/^[\s\S]*(?:#\s*(?:新闻|体育|娱乐|财经|科技|汽车))/m,
];

const NAV_BLOCK_PATTERNS: RegExp[] = [
	/登录[\s\S]{0,20}(?:搜索|注册|媒体)/, // 登录 + 搜索块
	/(?:媒体品牌|企业服务)[\s\S]{0,50}(?:搜索|登录)/,
	/(?:新浪|搜狐|网易)[\s\S]{0,30}(?:登录|注册)/,
];

export function cleanSnippet(raw: string): string {
	if (!raw) return raw;
	let text = raw;

	// ── 1. 解码 HTML 实体 ──────────────────────────────────────
	text = text
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/g, "'")
		.replace(/&#(\d+);/g, (_: string, num: string) => String.fromCharCode(parseInt(num, 10)))
		.replace(/&#x([0-9a-fA-F]+);/g, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));

	// ── 2. 移除 HTML 标签 ─────────────────────────────────────
	text = text.replace(/<[^>]+>/g, " ");

	// ── 3. 移除全行噪音（前缀匹配） ─────────────────────────
	const lines = text.split("\n");
	const cleaned = lines.filter((line) => {
		const stripped = line.trim();
		if (!stripped) return true; // 保留空行
		// 过滤：全行只有标点/符号
		if (/^[。.!?,，、；：""''（）【】《》\-+=•·|]+$/.test(stripped)) return false;
		// 过滤：纯数字+标点的行
		if (/^[\d\s.。]+$/.test(stripped) && stripped.length < 5) return false;
		// 过滤：匹配噪音前缀
		for (const pat of NOISE_LINE_PREFIXES) {
			if (pat.test(stripped)) return false;
		}
		return true;
	});
	text = cleaned.join("\n");

	// ── 4. 移除噪音文本块（正则全局替换） ───────────────────
	for (const pat of NAV_BLOCK_PATTERNS) {
		text = text.replace(pat, " ");
	}

	// ── 5. 移除 Markdown 残留（标题语法残留） ─────────────
	text = text.replace(/^#+\s*/gm, "");
	text = text.replace(/\*+[_*/]+/g, "");

	// ── 6. 移除站点顶栏残留文字 ────────────────────────────
	text = text.replace(
		/(?:^|\n)\s*(?:新闻|体育|娱乐|财经|汽车|科技|时尚|手机|数码|房产|家居|教育|军事|游戏|旅游|健康|美食|女人|视频)\s*$/gim,
		"",
	);
	text = text.replace(/(?:^|\n)\s*(?:SPORTS|FINANCE|ENTERTAINMENT|TECH)\s*$/gim, "");

	// ── 7. 合并多余空白 ────────────────────────────────────
	text = text
		.replace(/\s{2,}/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	// ── 8. 噪音判别：内容太少则返回空字符串 ───────────────
	if (isMostlyNoise(text)) return "";

	return text;
}

/**
 * 判断 snippet 是否内容太少（大部分是噪音）
 * 阈值：有效字符 < 30 且行数 < 3 → 判定为噪音
 */
function isMostlyNoise(text: string): boolean {
	const content = text.replace(/\s/g, "");
	// 有效字符占比 < 30% 且总字符 < 100 → 噪音
	return content.length < 100 && content.length / Math.max(text.length, 1) < 0.3;
}
