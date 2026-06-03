/**
 * 官方可信源白名单 + 权威评分配置
 *
 * 数据与逻辑分离：配置数据集中管理，便于维护和迭代。
 */

// ============================================================================
// §1 — 官方可信源白名单（Set，O(1) 查找）
// ============================================================================
// 当前未直接参与过滤（过滤走 authorityScore），保留作文档参考和将来强制过滤用。

export const TRUSTED_DOMAINS = new Set([
	// ── Tier 1：顶级国际通讯社 / 报纸（10分）
	"reuters.com",
	"wsj.com",
	"ap.org",
	"afp.com",
	"nytimes.com",
	"theguardian.com",
	"washingtonpost.com",
	// ── Tier 2：权威英文媒体（9分）
	"bbc.com",
	"bloomberg.com",
	"economist.com",
	"ft.com",
	"usatoday.com",
	"latimes.com",
	"cnbc.com",
	"businessinsider.com",
	// ── Tier 3：知名英文科技媒体（8分）
	"theverge.com",
	"techcrunch.com",
	"arstechnica.com",
	"wired.com",
	"engadget.com",
	"cnet.com",
	"zdnet.com",
	"pcmag.com",
	"theinformation.com",
	"axios.com",
	"macrumors.com",
	"venturebeat.com",
	"techmeme.com",
	// ── Tier 4：学术与科学数据库（10分）
	"scholar.google.com",
	"pubmed.ncbi.nlm.nih.gov",
	"nature.com",
	"science.org",
	"cell.com",
	"arxiv.org",
	// ── Tier 5：独立事实核查网站（8分）
	"snopes.com",
	"politifact.com",
	"factcheck.org",
	"adfontesmedia.com",
	// ── Tier 6：权威中文媒体（7分）
	"36kr.com",
	"cna.com.tw",
	"scmp.com",
	"guancha.cn",
	"thepaper.cn",
	"jiemian.com",
	"caixin.com",
	"xinhuanet.com",
	"people.com.cn",
	"gov.cn",
	// ── Tier 7：权威行业 / 政府 / 学术机构（7分）
	"github.com",
	"ieee.org",
	"nist.gov",
	"nih.gov",
	// ── Tier 8：国际组织与官方统计机构（6分）
	"who.int",
	"un.org",
	"wto.org",
	"imf.org",
	"worldbank.org",
	"ourworldindata.org",
	"stats.gov.cn",
	"bls.gov",
	"ec.europa.eu/eurostat",
	// ── 补充：常见科技 / 商业新闻源（6分，基础级）
	"forbes.com",
	"lightreading.com",
	"venturesquare.net",
	"streetinsider.com",
	"prnewswire.com",
	"businesswire.com",
]);

// ============================================================================
// §2 — 权威域名评分（Record，hostname → 分数 5~10）
// ============================================================================
// 核心过滤逻辑：仅对白名单内域名评分，非白名单域名不进入结果集。
// 评分标准：
//   10分 — 顶级学术数据库 / 顶级通讯社
//    9分 — 权威英文媒体
//    8分 — 科技媒体 / 事实核查机构
//    7分 — 权威中文媒体 / 行业机构
//    6分 — 常见商业科技新闻源（补充级）
//    5分 — 其他经多引擎验证的有效来源

export const AUTHORITY_SCORE: Record<string, number> = {
	// ── Tier 1：学术与科学数据库（最高信任度，10分）
	"scholar.google.com": 10,
	"pubmed.ncbi.nlm.nih.gov": 10,
	"nature.com": 10,
	"science.org": 10,
	"cell.com": 10,
	"arxiv.org": 10,
	// ── Tier 2：顶级国际通讯社 / 报纸（10分）
	"reuters.com": 10,
	"wsj.com": 10,
	"ap.org": 10,
	"afp.com": 10,
	"nytimes.com": 10,
	"theguardian.com": 10,
	"washingtonpost.com": 10,
	// ── Tier 3：权威英文媒体（9分）
	"bbc.com": 9,
	"bloomberg.com": 9,
	"economist.com": 9,
	"ft.com": 9,
	"cnbc.com": 9,
	"businessinsider.com": 9,
	// ── Tier 4：科技媒体 + 事实核查（8分）
	"theverge.com": 8,
	"techcrunch.com": 8,
	"arstechnica.com": 8,
	"wired.com": 8,
	"engadget.com": 8,
	"cnet.com": 8,
	"zdnet.com": 8,
	"pcmag.com": 8,
	"macrumors.com": 8,
	"axios.com": 8,
	"venturebeat.com": 8,
	"snopes.com": 8,
	"politifact.com": 8,
	"factcheck.org": 8,
	"adfontesmedia.com": 8,
	// ── Tier 5：权威中文媒体（7分）：澎湃、财新、观察者、参考消息等严肃媒体
	// ── Tier 5b：商业中文门户（5分）：163、36kr、sina等商业资讯门户，非严肃新闻源
	"36kr.com": 5, // 商业门户，非严肃媒体
	"cna.com.tw": 7,
	"scmp.com": 7,
	"guancha.cn": 7,
	"thepaper.cn": 7,
	"jiemian.com": 7,
	"caixin.com": 7,
	"xinhuanet.com": 7,
	"people.com.cn": 7,
	// ── Tier 6：权威行业 / 政府 / 学术机构（7分）
	"github.com": 7,
	"ieee.org": 7,
	"nist.gov": 7,
	"nih.gov": 7,
	// ── Tier 7：国际组织与官方统计机构（6分）
	"who.int": 6,
	"un.org": 6,
	"wto.org": 6,
	"imf.org": 6,
	"worldbank.org": 6,
	"ourworldindata.org": 6,
	"stats.gov.cn": 6,
	"bls.gov": 6,
	"ec.europa.eu/eurostat": 6,
	// ── 补充：常见商业科技新闻源（6分，基础级）
	"forbes.com": 6,
	"lightreading.com": 6,
	"venturesquare.net": 6,
	"streetinsider.com": 6,
	"prnewswire.com": 6,
	"businesswire.com": 6,
	// ── 中文权威媒体（7分）
	"163.com": 5, // 商业门户，非严肃媒体
	"sina.com.cn": 5, // 商业门户，非严肃媒体
	"sohu.com": 5, // 商业门户，非严肃媒体
	"qq.com": 5, // 商业门户，非严肃媒体
	"ifeng.com": 5, // 商业门户，非严肃媒体
	"cnevpost.com": 7,
	"toutiao.com": 6,
	"bilibili.com": 6,
	"zhihu.com": 6,
	// ── 中文政府/学术（7分）
	"jyb.cn": 7,
	"cssn.cn": 7,
	"gmw.cn": 7,
	// ── 中文财经（7分）
	"eastmoney.com": 7,
	"xueqiu.com": 6,
	"cls.cn": 7,
};

// ============================================================================
// §3 — 评分工具函数（与配置数据同模块）
// ============================================================================

/** 缓存权威分数，避免每次重复查找 */
const scoreCache = new Map<string, number>();

/**
 * 标准化 URL：去掉 query string 和 fragment，用于共识比较
 */
/**
 * 标准化 URL：去掉 query string、fragment 和移动端子域名
 *
 * 移动端 vs 桌面端统一：
 *   m.36kr.com  → 36kr.com
 *   m.163.com   → 163.com
 *   m.sina.com.cn → sina.com.cn
 *   m.sports.sina.com.cn → sports.sina.com.cn
 *
 * 多引擎找到同一文章的不同子域名版本时，
 * 标准化后可形成跨引擎共识（firm / supported）。
 */
export function normalizeUrl(url: string): string {
	try {
		const u = new URL(url);
		let host = u.hostname;

		// 去掉移动端子域名前缀（m. / mobile. / news.）
		host = host.replace(/^(?:m|mobile|news|tech|finance|sports)\./, "");

		// 去掉 www 前缀（不影响主域名判断）
		host = host.replace(/^www\./, "");

		return `${u.protocol}//${host}${u.pathname}`;
	} catch {
		// 非标准 URL，移除最常见的跟踪参数
		return url.split("?")[0].split("#")[0];
	}
}

/**
 * 获取 URL 的权威分数（0 = 非白名单域名，直接过滤）
 */
// §4 — 体育类权威来源（新增，解决「苏超」等国内联赛搜索被全过滤问题）
export const SPORTS_DOMAINS: Record<string, number> = {
	// ── 国内足球 / 篮球（7分）
	"sports.163.com": 5, // 商业门户体育频道，非严肃媒体
	"sports.sina.com.cn": 5, // 商业门户体育，非严肃媒体
	"sports.sohu.com": 5, // 商业门户体育，非严肃媒体
	"sports.qq.com": 5, // 商业门户体育，非严肃媒体
	"sports.eastmoney.com": 7, // 东方财富体育
	"zuqiu.163.com": 5, // 商业门户，非严肃媒体
	"basketball.163.com": 5, // 商业门户，非严肃媒体
	"football.163.com": 5, // 商业门户，非严肃媒体
	"lianhong.com": 7, // 足球报
	"sports.cctv.com": 7, // CCTV体育
	"huanqiu.com/sports": 6, // 环球网体育
	"chinanews.com/sports": 6, // 中新社体育
	"hupu.com": 7, // 虎扑（国内最大体育社区）
	"douyu.com/sports": 6, // 斗鱼体育
	"bilibili.com/sports": 6, // B站体育区
	// ── 国外体育媒体（7分）
	"espn.com": 7, // ESPN
	"bbc.com/sport": 7, // BBC体育
	"theguardian.com/sport": 7, // 卫报体育
	"skysports.com": 7, // 天空体育
	"transfermarkt.com": 7, // 德国转会市场
	"soccerway.com": 7, // 全球足球数据库
	"sofascore.com": 7, // 比分数据
};

export function getAuthorityScore(url: string): number {
	const normUrl = normalizeUrl(url);
	if (scoreCache.has(normUrl)) return scoreCache.get(normUrl)!;
	try {
		const hostname = new URL(normUrl).hostname;
		// 优先查通用权威列表
		for (const [domain, score] of Object.entries(AUTHORITY_SCORE)) {
			if (hostname.includes(domain)) {
				scoreCache.set(normUrl, score);
				return score;
			}
		}
		// 再查体育专项列表
		for (const [domain, score] of Object.entries(SPORTS_DOMAINS)) {
			if (hostname.includes(domain)) {
				scoreCache.set(normUrl, score);
				return score;
			}
		}
	} catch {
		/* invalid url */
	}
	scoreCache.set(normUrl, 0);
	return 0;
}
