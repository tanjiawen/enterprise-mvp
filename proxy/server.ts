/**
 * enterprise-mvp search proxy — v2.0
 *
 * 企业级搜索代理：并行、降级、缓存、质量评分、健康检查
 *
 * Runs on 127.0.0.1:3047. API keys never leave this machine.
 *
 * §1  — 类型定义
 * §2  — 常量配置
 * §3  — 权威评分（委托至 trusted-domains.ts）
 * §4  — 缓存层
 * §5  — 请求日志
 * §6  — 各引擎搜索函数（差异化超时）
 * §7  — 质量评分 + 严谨结果处理
 * §8  — 并行聚合（crossSearch v2）
 * §9  — 健康检查
 * §10 — HTTP 服务器
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netCreateServer } from "node:net";
import { cleanSnippet } from "../.pi/extensions/utils/snippet-cleaner.ts";
import { getAuthorityScore, normalizeUrl } from "./trusted-domains.ts";

// ============================================================================
// §1  — 类型定义
// ============================================================================

interface SearchResult {
	title: string;
	url: string;
	snippet: string;
	source: string;
}

// 带质量评分的结果
interface ScoredResult extends SearchResult {
	authorityScore: number; // 权威域名得分（5-10）
	confidence: "high" | "medium" | "low"; // 跨引擎置信度
	citingEngines: string[]; // 引用该结果的引擎列表
}

// 单引擎搜索结果（含耗时和评分后结果）
interface EngineResult {
	engine: string;
	results: SearchResult[]; // 原始结果
	count: number; // 过滤前的原始结果数
	filteredCount: number; // 因非官方来源被过滤的数量
	trustedCount: number; // 过滤后进入评分的结果数
	latencyMs: number;
	error?: string;
	scoredResults?: ScoredResult[]; // 评分后的结果（用于 per-engine 展示）
}

// 聚合后的完整响应
interface CrossResult {
	query: string;
	sources: EngineResult[];
	// 客观严谨结果集
	firmed: ScoredResult[]; // 2+ 引擎共识，high confidence
	supported: ScoredResult[]; // 2 引擎共识，medium confidence
	unique: ScoredResult[]; // 单引擎，low confidence
	consensusUrls: string[]; // 共识 URL 列表（用于溯源）
	/** 各引擎独立结果（未合并，用于两阶段分析） */
	perEngineResults: {
		engine: string;
		results: ScoredResult[];
		totalFound: number;
		trustedFound: number;
		error?: string;
	}[];
	// 元信息
	warnings: string[]; // 部分引擎失败时的警告
	engineCount: number; // 成功返回结果的引擎数
	totalEngines: number; // 总引擎数
	// 过滤统计
	totalFiltered: number; // 因非官方来源被过滤的数量
	trustedTotal: number; // 进入结果集的总数
	totalRaw: number; // 原始总数
}

// 健康检查状态
interface HealthStatus {
	status: "ok" | "degraded" | "failed";
	latencyMs?: number;
	keyValid?: boolean;
	fallback?: string;
	error?: string;
}

// 请求日志条目
interface RequestLogEntry {
	timestamp: string;
	engine: string;
	query: string;
	latencyMs: number;
	resultCount: number;
	status: "ok" | "error";
	error?: string;
}

// ============================================================================
// §2  — 常量配置
// ============================================================================

const PORT = 3047;
const LOG_DIR = "/tmp/enterprise-mvp-logs";
const LOG_FILE = `${LOG_DIR}/requests.jsonl`;
const CACHE_STATS_FILE = `${LOG_DIR}/cache-stats.json`;

// 各引擎差异化超时（ms）
const TIMEOUT = {
	tavily: 12_000, // 带认证 + advanced 深度
	exa: 15_000, // 内容最重
	anysearch: 8_000, // 匿名降级，8s 足够
} as const;

// 缓存 TTL（ms）
const CACHE_TTL_MS = 5 * 60 * 1_000; // 5 分钟

const config = {
	tavily: {
		key: process.env.TAVILY_API_KEY ?? "",
		endpoint: "https://api.tavily.com/search",
	},
	exa: {
		key: process.env.EXA_API_KEY ?? "",
		endpoint: "https://api.exa.ai/search",
	},
	anysearch: {
		key: process.env.ANYSEARCH_API_KEY ?? "",
		endpoint: "https://api.anysearch.com/v1/search",
	},
};

// ============================================================================
// §3  — 权威评分（数据与逻辑已迁移至 trusted-domains.ts）
// ============================================================================

// ============================================================================
// §4  — 缓存层（方案 B）
// ============================================================================

interface CacheEntry {
	data: SearchResult[];
	expire: number;
}

const searchCache = new Map<string, CacheEntry>();

function cacheKey(engine: string, query: string, num: number): string {
	return `${engine}:${query}:${num}`;
}

function getCached(engine: string, query: string, num: number): SearchResult[] | null {
	const entry = searchCache.get(cacheKey(engine, query, num));
	if (!entry) return null;
	if (Date.now() > entry.expire) {
		searchCache.delete(cacheKey(engine, query, num));
		return null;
	}
	return entry.data;
}

function setCached(engine: string, query: string, num: number, data: SearchResult[]): void {
	searchCache.set(cacheKey(engine, query, num), {
		data,
		expire: Date.now() + CACHE_TTL_MS,
	});
}

// ============================================================================
// §5  — 请求日志（方案 E）
// ============================================================================

const requestLog: RequestLogEntry[] = [];
const MAX_LOG_SIZE = 1000;

// 持久化日志：追加写入 LOG_FILE（JSONL 格式），每次新请求追加一行
function writePersistentLog(entry: RequestLogEntry): void {
	try {
		mkdirSync(LOG_DIR, { recursive: true });
		appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`, "utf8");
	} catch {
		// 日志写入失败不影响主流程，静默忽略
	}
}

// 缓存统计持久化
function writeCacheStats(): void {
	try {
		mkdirSync(LOG_DIR, { recursive: true });
		const stats = {
			timestamp: new Date().toISOString(),
			size: searchCache.size,
			keys: [...searchCache.keys()],
		};
		writeFileSync(CACHE_STATS_FILE, JSON.stringify(stats, null, 2), "utf8");
	} catch {
		/* ignore */
	}
}

function logRequest(entry: RequestLogEntry): void {
	requestLog.push(entry);
	if (requestLog.length > MAX_LOG_SIZE) requestLog.shift();
	writePersistentLog(entry); // 持久化写入文件
}

// ============================================================================
// §6  — 各引擎搜索函数（差异化超时）
// ============================================================================

// 带超时控制的 fetch 包装器
async function fetchWithTimeout(url: string, options: RequestInit & { timeoutMs?: number }): Promise<Response> {
	const { timeoutMs = 15_000, ...fetchOptions } = options;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(url, { ...fetchOptions, signal: controller.signal });
		return res;
	} finally {
		clearTimeout(timer);
	}
}

// ── Tavily ──────────────────────────────────────────────────────────────────

async function searchTavily(query: string, num: number): Promise<SearchResult[]> {
	const cached = getCached("tavily", query, num);
	if (cached) return cached;

	if (!config.tavily.key) return [];

	const body = {
		api_key: config.tavily.key,
		query,
		max_results: num,
		search_depth: "advanced",
		language: "auto",
		// NOTE: 移除了 topic:"news" — 体育内容（苏超等）不在 news 分类会严重降权。
		// 如需强制类别可加 category 参数（news/sports/science/business/technology）
		include_answer: true,
		include_raw_content: false,
		include_images: false,
		chunks_per_source: 3,
		include_domains: [],
		exclude_domains: [],
	};

	const res = await fetchWithTimeout(config.tavily.endpoint, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		timeoutMs: TIMEOUT.tavily,
	});

	if (!res.ok) throw new Error(`Tavily ${res.status}`);

	const json: { results?: { title: string; url: string; content: string }[] } = await res.json();
	const results = (json.results ?? []).slice(0, num).map((r) => {
		const score = getAuthorityScore(r.url);
		return {
			title: r.title,
			url: r.url,
			snippet: cleanSnippet(r.content),
			source: "tavily",
			authorityScore: score,
			confidence: score > 0 ? "low" : ("low" as const),
			citingEngines: [] as string[],
		};
	});

	setCached("tavily", query, num, results);
	return results;
}

// ── Exa ─────────────────────────────────────────────────────────────────────
async function searchExa(query: string, num: number): Promise<SearchResult[]> {
	const cached = getCached("exa", query, num);
	if (cached) return cached;

	if (!config.exa.key) return [];

	const sevenDaysAgo = new Date();
	sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
	const startDate = sevenDaysAgo.toISOString().split("T")[0];

	const body = {
		query,
		type: "auto",
		startPublishedDate: startDate,
		useAutoprompt: true,
		max_results: num,
		contents: { text: true, highlights: true },
	};

	const res = await fetchWithTimeout(config.exa.endpoint, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"x-api-key": config.exa.key,
		},
		body: JSON.stringify(body),
		timeoutMs: TIMEOUT.exa,
	});

	if (!res.ok) throw new Error(`Exa ${res.status}`);

	const json: {
		results?: { title: string; url: string; text?: string; highlights?: string[] }[];
	} = await res.json();

	const results = (json.results ?? []).slice(0, num).map((r) => ({
		title: r.title,
		url: r.url,
		snippet: r.text?.trim() || r.highlights?.[0]?.trim() || r.url,
		source: "exa",
	}));

	setCached("exa", query, num, results);
	return results;
}

// ── AnySearch ────────────────────────────────────────────────────────────────
async function searchAnysearch(query: string, num: number): Promise<SearchResult[]> {
	const cached = getCached("anysearch", query, num);
	if (cached) return cached;

	const baseBody = {
		query,
		max_results: num,
		constraint: { freshness: "week" }, // 一周内最新
		language: "auto", // 自动判断语言
	};

	async function doFetch(authHeader?: string): Promise<Response> {
		const headers: Record<string, string> = { "Content-Type": "application/json" };
		if (authHeader) headers.Authorization = `Bearer ${authHeader}`;
		return fetchWithTimeout(config.anysearch.endpoint, {
			method: "POST",
			headers,
			body: JSON.stringify(baseBody),
			timeoutMs: TIMEOUT.anysearch,
		});
	}

	// ① 优先带 key 请求
	let res: Response;
	if (config.anysearch.key) {
		res = await doFetch(config.anysearch.key);
		// ② key 收到 401/403 → 静默降级匿名
		if (res.status === 401 || res.status === 403) {
			res = await doFetch(undefined);
		}
	} else {
		res = await doFetch(undefined);
	}

	// AnySearch API 已下线（404/503 持续），静默返回空数组，不抛异常
	if (!res.ok) return [];

	const json: {
		code?: number;
		data?: {
			results?: {
				title: string;
				url: string;
				description?: string;
				content?: string;
				source?: string;
			}[];
		};
	} = await res.json();

	// AnySearch API 返回格式与 Tavily 不同：
	//   - description: 几乎始终为空（页面摘要）
	//   - content: 实际文章正文内容，通常干净无需清洗
	//   - source: 原始内容站点的域名
	const rawResults = json.data?.results ?? [];
	const results = rawResults.slice(0, num).map((r) => {
		// 优先用 content（正文），description 为空时作为补充
		const rawText = r.content?.trim() || r.description?.trim();
		// AnySearch content 本身是干净文本，不需要 cleanSnippet 处理
		// 若为空则用 URL 本身作为兜底
		const snippet = rawText || r.url;
		return {
			title: r.title,
			url: r.url,
			snippet,
			source: r.source ?? new URL(r.url).hostname,
		};
	});

	setCached("anysearch", query, num, results);
	return results;
}

// ============================================================================
// §7  — 质量评分 + 严谨结果处理（方案 C 核心）
// ============================================================================

/**
 * 为单个引擎的结果附加权威分数和置信度
 */
/**
 * 为结果附加权威分数，并将非官方可信源结果直接过滤丢弃
 * 核心原则：只返回来自白名单域名的结果，其余丢弃
 */
function scoreResults(results: SearchResult[], engine: string): { scored: ScoredResult[]; filtered: number } {
	const scored: ScoredResult[] = [];
	let filtered = 0;

	for (const r of results) {
		const score = getAuthorityScore(r.url);
		if (score === 0) {
			// 非白名单来源 → 直接丢弃，不进入结果集
			filtered++;
			continue;
		}
		scored.push({
			...r,
			authorityScore: score,
			confidence: "low" as const,
			citingEngines: [engine],
		});
	}

	return { scored, filtered };
}

/**
 * 合并多引擎结果，计算跨引擎共识置信度
 *
 * 客观严谨原则：
 *   - "high"   ：≥ 3 引擎共同引用（最强共识）
 *   - "medium" ：= 2 引擎共同引用（中等共识）
 *   - "low"    ：仅 1 引擎引用（需谨慎对待）
 */
function mergeAndScore(sources: EngineResult[]): {
	firmed: ScoredResult[];
	supported: ScoredResult[];
	unique: ScoredResult[];
	consensusUrls: string[];
} {
	// 按标准化 URL 聚合（核心：不同引擎的同一文章 URL 可能有跟踪参数）
	const urlMap = new Map<
		string,
		{
			engines: Set<string>;
			results: ScoredResult[];
			authorityScores: number[];
			normUrl: string; // 标准化 URL（用于共识输出）
		}
	>();

	for (const src of sources) {
		const { scored, filtered } = scoreResults(src.results, src.engine);
		src.filteredCount = filtered; // 回写，用于统计
		for (const r of scored) {
			const norm = normalizeUrl(r.url);
			if (!urlMap.has(norm)) {
				urlMap.set(norm, { engines: new Set(), results: [], authorityScores: [], normUrl: norm });
			}
			const entry = urlMap.get(norm)!;
			entry.engines.add(src.engine);
			entry.results.push(r);
			entry.authorityScores.push(r.authorityScore);
		}
	}

	const firmed: ScoredResult[] = [];
	const supported: ScoredResult[] = [];
	const unique: ScoredResult[] = [];
	const consensusUrls: string[] = [];

	// 按引用引擎数量降序排列，确保高共识结果在前
	const sorted = [...urlMap.entries()].sort((a, b) => b[1].engines.size - a[1].engines.size);

	for (const [, entry] of sorted) {
		const count = entry.engines.size;
		// 选取该 URL 下权威分最高的结果作为代表
		const bestResult = entry.results.reduce((best, curr) =>
			curr.authorityScore > best.authorityScore ? curr : best,
		);

		// 客观严谨的权威分 = 引擎共识数 × 基础域名权威分（越大越可信）
		const baseScore = Math.max(...entry.authorityScores);
		const citedResult: ScoredResult = {
			...bestResult,
			url: entry.normUrl, // 输出标准化 URL
			citingEngines: [...entry.engines],
			confidence: count >= 3 ? "high" : count === 2 ? "medium" : "low",
			// 公式：共识引擎数 × 域名基础分，3引擎共识×10分=30分，2引擎×8分=16分
			authorityScore: count * baseScore,
		};

		if (count >= 2) {
			consensusUrls.push(entry.normUrl);
			if (count >= 3) firmed.push(citedResult);
			else supported.push(citedResult);
		} else {
			unique.push(citedResult);
		}
	}

	return { firmed, supported, unique, consensusUrls };
}

// ============================================================================
// §8  — 并行聚合 crossSearch v2（方案 A 核心）
// ============================================================================

const TOTAL_ENGINES = 3;

async function crossSearch(query: string, num: number): Promise<CrossResult> {
	const _start = Date.now();

	// 并行发起三引擎请求（方案 A：Promise.allSettled）
	const settled = await Promise.allSettled([
		searchTavily(query, num),
		searchExa(query, num),
		searchAnysearch(query, num),
	]);

	const engines = ["tavily", "exa", "anysearch"] as const;
	const sources: EngineResult[] = [];
	const warnings: string[] = [];

	for (let i = 0; i < settled.length; i++) {
		const t0 = Date.now();
		const engine = engines[i];
		const r = settled[i];

		if (r.status === "fulfilled") {
			// 对该引擎结果进行权威评分（与 mergeAndScore 中的逻辑一致）
			const { scored, filtered } = scoreResults(r.value, engine);
			sources.push({
				engine,
				results: r.value,
				count: r.value.length,
				filteredCount: filtered,
				trustedCount: scored.length,
				latencyMs: Date.now() - t0,
				scoredResults: scored,
			});
			logRequest({
				timestamp: new Date().toISOString(),
				engine,
				query,
				latencyMs: Date.now() - t0,
				resultCount: r.value.length,
				status: "ok",
			});
		} else {
			const latencyMs = Date.now() - t0;
			sources.push({
				engine,
				results: [],
				count: 0,
				filteredCount: 0,
				trustedCount: 0,
				latencyMs,
				error: String(r.reason).substring(0, 120),
			});
			warnings.push(`${engine} 调用失败：${String(r.reason).substring(0, 80)}`);
			logRequest({
				timestamp: new Date().toISOString(),
				engine,
				query,
				latencyMs,
				resultCount: 0,
				status: "error",
				error: String(r.reason).substring(0, 120),
			});
		}
	}

	// 质量评分聚合
	const { firmed, supported, unique, consensusUrls } = mergeAndScore(sources);

	// 汇总各引擎过滤统计
	// totalFiltered = 原始总数 - 过滤后可信总数（精确）
	const rawTotal = sources.reduce((s, src) => s + src.count, 0);
	// trustedTotal = 最终进入结果集的数量（firmed + supported + unique）
	const trustedTotal = firmed.length + supported.length + unique.length;
	const totalFiltered = rawTotal - trustedTotal;

	// 如果所有结果都被过滤，追加警告
	if (trustedTotal === 0 && sources.some((s) => s.count > 0)) {
		warnings.push(`所有 ${rawTotal} 条结果均来自非官方来源，已被过滤。建议更换查询词或降低严格程度。`);
	}

	// 构建各引擎独立结果（用于 Stage 1 分引擎展示）
	const perEngineResults = sources.map((src) => ({
		engine: src.engine,
		results: src.scoredResults ?? [],
		totalFound: src.count,
		trustedFound: (src.scoredResults ?? []).length,
		error: src.error,
	}));

	return {
		query,
		sources,
		firmed,
		supported,
		unique,
		consensusUrls,
		perEngineResults,
		warnings,
		engineCount: sources.filter((s) => s.count > 0).length,
		totalEngines: TOTAL_ENGINES,
		// 过滤统计
		totalFiltered,
		trustedTotal,
		totalRaw: sources.reduce((s, src) => s + src.count, 0),
	};
}

// ============================================================================
// §9  — 健康检查（方案 D）
// ============================================================================

const healthCache = new Map<string, { status: HealthStatus; expire: number }>();
const HEALTH_TTL_MS = 60_000; // 1 分钟缓存

async function checkEngineHealth(engine: string): Promise<HealthStatus> {
	const cached = healthCache.get(engine);
	if (cached && cached.expire > Date.now()) return cached.status;

	const t0 = Date.now();
	const testQuery = "test";

	try {
		if (engine === "tavily") {
			if (!config.tavily.key) throw new Error("no key");
			await fetchWithTimeout(config.tavily.endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					api_key: config.tavily.key,
					query: testQuery,
					max_results: 1,
					search_depth: "basic",
				}),
				timeoutMs: 5_000,
			}).then((r) => {
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
			});
			const s: HealthStatus = { status: "ok", latencyMs: Date.now() - t0 };
			healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
			return s;
		} else if (engine === "exa") {
			if (!config.exa.key) throw new Error("no key");
			await fetchWithTimeout(config.exa.endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-api-key": config.exa.key },
				body: JSON.stringify({ query: testQuery, max_results: 1 }),
				timeoutMs: 5_000,
			}).then((r) => {
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
			});
			const s: HealthStatus = { status: "ok", latencyMs: Date.now() - t0 };
			healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
			return s;
		} else {
			// AnySearch：探测 key 是否有效
			if (config.anysearch.key) {
				const r = await fetchWithTimeout(config.anysearch.endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${config.anysearch.key}`,
					},
					body: JSON.stringify({ query: testQuery, max_results: 1 }),
					timeoutMs: 5_000,
				});
				if (r.status === 401 || r.status === 403) {
					const s: HealthStatus = {
						status: "degraded",
						keyValid: false,
						fallback: "anonymous",
						latencyMs: Date.now() - t0,
					};
					healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
					return s;
				}
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				const s: HealthStatus = { status: "ok", keyValid: true, latencyMs: Date.now() - t0 };
				healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
				return s;
			} else {
				const s: HealthStatus = { status: "ok", keyValid: false, fallback: "anonymous" };
				healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
				return s;
			}
		}
	} catch (err) {
		const s: HealthStatus = { status: "failed", error: String(err).substring(0, 80), latencyMs: Date.now() - t0 };
		healthCache.set(engine, { status: s, expire: Date.now() + HEALTH_TTL_MS });
		return s;
	}
}

// ============================================================================
// §10 — HTTP 服务器
// ============================================================================

const server = createServer(async (req, res) => {
	// ── CORS ────────────────────────────────────────────────────────────────
	res.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:3047");
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type");

	if (req.method === "OPTIONS") {
		res.writeHead(204);
		res.end();
		return;
	}

	const pathname = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`).pathname;
	const qs = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`).searchParams;

	// ── 健康检查 GET /health ──────────────────────────────────────────────
	if (req.method === "GET" && pathname === "/health") {
		const [tavily, exa, anysearch] = await Promise.all([
			checkEngineHealth("tavily"),
			checkEngineHealth("exa"),
			checkEngineHealth("anysearch"),
		]);
		const all = [tavily, exa, anysearch];
		const okCount = all.filter((s) => s.status === "ok").length;
		const overall = okCount === 3 ? "ok" : okCount > 0 ? "degraded" : "failed";
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify({
				overall,
				tavily,
				exa,
				anysearch,
				cacheSize: searchCache.size,
				logSize: requestLog.length,
			}),
		);
		return;
	}

	// ── 统计 GET /stats ───────────────────────────────────────────────────
	if (req.method === "GET" && pathname === "/stats") {
		const filterEngine = qs.get("engine");
		const since = qs.get("since");
		let entries = requestLog;
		if (filterEngine) entries = entries.filter((e) => e.engine === filterEngine);
		if (since) entries = entries.filter((e) => e.timestamp >= since);
		const ok = entries.filter((e) => e.status === "ok");
		const errs = entries.filter((e) => e.status === "error");
		const avgLatency = ok.length ? Math.round(ok.reduce((s, e) => s + e.latencyMs, 0) / ok.length) : 0;
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify({
				totalRequests: entries.length,
				okCount: ok.length,
				errorCount: errs.length,
				avgLatencyMs: avgLatency,
				byEngine: Object.fromEntries(
					["tavily", "exa", "anysearch"].map((e) => {
						const eLog = requestLog.filter((l) => l.engine === e);
						return [
							e,
							{
								count: eLog.length,
								ok: eLog.filter((l) => l.status === "ok").length,
								err: eLog.filter((l) => l.status === "error").length,
								avgLatencyMs: eLog.filter((l) => l.status === "ok").length
									? Math.round(
											eLog.filter((l) => l.status === "ok").reduce((s: number, l) => s + l.latencyMs, 0) /
												eLog.filter((l) => l.status === "ok").length,
										)
									: 0,
							},
						];
					}),
				),
				// 最近 10 条记录
				recent: entries.slice(-10),
			}),
		);
		return;
	}

	// ── 缓存统计 GET /cache/stats ──────────────────────────────────────
	if (req.method === "GET" && pathname === "/cache/stats") {
		const entries = [...searchCache.entries()].map(([k, v]) => ({
			key: k,
			expireIn: `${Math.max(0, Math.round((v.expire - Date.now()) / 1000))}s`,
		}));
		const logLineCount = (() => {
			try {
				if (existsSync(LOG_FILE)) {
					return readFileSync(LOG_FILE, "utf8").trim().split("\n").filter(Boolean).length;
				}
			} catch {}
			return 0;
		})();
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify(
				{
					cacheSize: searchCache.size,
					entries,
					logFile: LOG_FILE,
					logLineCount,
				},
				null,
				2,
			),
		);
		return;
	}

	// ── 缓存清除 POST /cache/clear ────────────────────────────────────
	if (req.method === "POST" && pathname === "/cache/clear") {
		const count = searchCache.size;
		searchCache.clear();
		writeCacheStats();
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: true, clearedEntries: count }));
		return;
	}

	// ── 请求日志 GET /logs ─────────────────────────────────────────────
	if (req.method === "GET" && pathname === "/logs") {
		const limit = parseInt(qs.get("limit") ?? "100", 10);
		const filterEngine = qs.get("engine");
		const since = qs.get("since");
		let logs: RequestLogEntry[] = [];
		try {
			if (existsSync(LOG_FILE)) {
				const raw = readFileSync(LOG_FILE, "utf8").trim();
				if (raw) {
					logs = raw
						.split("\n")
						.map((line: string) => {
							try {
								return JSON.parse(line);
							} catch {
								return null;
							}
						})
						.filter(Boolean);
				}
			}
		} catch {}
		const filtered = logs
			.filter((l: RequestLogEntry) => !filterEngine || l.engine === filterEngine)
			.filter((l: RequestLogEntry) => !since || l.timestamp >= since)
			.slice(-limit);
		const ok = filtered.filter((l: RequestLogEntry) => l.status === "ok");
		const errs = filtered.filter((l: RequestLogEntry) => l.status === "error");
		const avgLatency = ok.length
			? Math.round(ok.reduce((s: number, l: RequestLogEntry) => s + l.latencyMs, 0) / ok.length)
			: 0;
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify(
				{
					total: filtered.length,
					okCount: ok.length,
					errorCount: errs.length,
					avgLatencyMs: avgLatency,
					logFile: LOG_FILE,
					entries: filtered,
				},
				null,
				2,
			),
		);
		return;
	}

	// ── 搜索接口 ────────────────────────────────────────────────────────────
	let body = "";
	for await (const chunk of req) body += chunk;

	let parsed: { query: string; num?: number } | undefined;
	try {
		parsed = JSON.parse(body);
	} catch {
		/* invalid JSON */
	}

	if (req.method !== "POST" || !parsed?.query) {
		res.writeHead(400, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: "POST /search/:engine with { query, num } required" }));
		return;
	}

	const { query, num = 5 } = parsed;

	// 差异化超时路由（单引擎直接调，超时由 fetchWithTimeout 控制）
	let payload: object;
	try {
		if (pathname === "/search/tavily") {
			payload = { results: await searchTavily(query, num) };
		} else if (pathname === "/search/exa") {
			payload = { results: await searchExa(query, num) };
		} else if (pathname === "/search/anysearch") {
			payload = { results: await searchAnysearch(query, num) };
		} else if (pathname === "/search/cross") {
			payload = await crossSearch(query, num);
		} else {
			res.writeHead(404, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "Not found" }));
			return;
		}
	} catch (err) {
		res.writeHead(500, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: String(err) }));
		return;
	}

	res.writeHead(200, { "Content-Type": "application/json" });
	res.end(JSON.stringify(payload));
});

// ============================================================================
// §11 — 健壮性：进程生命周期管理
// ============================================================================
// 防止静默崩溃：端口占用、异常抛出、信号终止全部有处理

const PID_FILE = "/tmp/enterprise-mvp-proxy.pid";

/** 写入 PID 文件，供 session_start 探测用 */
function writePidFile(): void {
	try {
		writeFileSync(PID_FILE, String(process.pid), "utf8");
	} catch {
		/* PID 文件写入失败不影响主流程 */
	}
}

/** 清理 PID 文件 */
function removePidFile(): void {
	try {
		if (existsSync(PID_FILE)) unlinkSync(PID_FILE);
	} catch {
		/* 忽略清理错误 */
	}
}

/** 安全关闭所有资源 */
function gracefulShutdown(signal: string): void {
	process.stdout.write(`\n[proxy] 收到 ${signal}，正在关闭...\n`);
	removePidFile();
	// 关闭 HTTP 服务器（如果已创建）
	if (server?.closeAllConnections) {
		server.closeAllConnections();
	}
	process.exit(0);
}

// §11.1 — 未捕获异常：任何地方 throw 了没 catch 的最后防线
process.on("uncaughtException", (err: Error) => {
	process.stderr.write(`[proxy] 未捕获异常：${err.message}\n${err.stack}\n`);
	removePidFile();
	process.exit(1);
});

// §11.2 — 未处理 Promise 拒绝：async 函数里 throw 了没 await 的
process.on("unhandledRejection", (reason: unknown) => {
	process.stderr.write(`[proxy] 未处理 Promise 拒绝：${reason}\n`);
	// 不 exit，只记录——某些拒绝可以恢复
});

// §11.3 — 信号处理：kill 能干净退出
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGHUP", () => gracefulShutdown("SIGHUP"));

// §11.4 — 主动探测端口（提前退出，不等 listen 再报错）
async function checkPortFree(): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const tester = netCreateServer();
		tester.once("error", (err: NodeJS.ErrnoException) => {
			if (err.code === "EADDRINUSE") {
				process.stderr.write(`[proxy] 端口 ${PORT} 已被占用，关闭旧进程：lsof -ti:${PORT} | xargs kill\n`);
				process.exit(1);
			}
			reject(err);
		});
		tester.once("listening", () => {
			tester.close();
			resolve();
		});
		tester.listen(PORT, "127.0.0.1");
	});
}

async function main(): Promise<void> {
	await checkPortFree();
	writePidFile();
	server
		.listen(PORT, "127.0.0.1")
		.on("error", (err: NodeJS.ErrnoException) => {
			if (err.code === "EADDRINUSE") {
				process.stderr.write(
					`[proxy] 端口 ${PORT} 已被占用，当前 PID=${process.pid}，旧进程请手动关闭：lsof -ti:${PORT} | xargs kill\n`,
				);
			} else if (err.code === "EACCES") {
				process.stderr.write(`[proxy] 无权限监听端口 ${PORT}（需要 root 或更高权限）\n`);
			} else {
				process.stderr.write(`[proxy] 服务器启动失败：${err.message}\n`);
			}
			removePidFile();
			process.exit(1);
		})
		.on("listening", () => {
			process.stdout.write(`enterprise-mvp search proxy v2.0 running on http://127.0.0.1:${PORT}\n`);
			process.stdout.write("Engines: tavily / exa / anysearch\n");
			process.stdout.write(
				"Endpoints: /search/{tavily,exa,anysearch,cross} /health /stats /cache/stats /cache/clear /logs\n",
			);
			process.stdout.write("Configure: TAVILY_API_KEY, EXA_API_KEY, ANYSEARCH_API_KEY\n");
			process.stdout.write(`[proxy] PID=${process.pid} 写入 ${PID_FILE}\n`);
		});
}

main();
