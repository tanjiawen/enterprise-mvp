/**
 * query tool — 统一查询工具（两阶段：分析 + 搜索）
 *
 * §1  — imports
 * §2  — 常量
 * §3  — 查询意图分类 + 关键词优化（analyzeQuery）
 * §4  — 实际搜索（doSearch）
 * §5  — session_start: proxy auto-start（含 FIX-B1: health check 不触发 counter）
 * §6  — 工具注册（query，含 mode 参数，含 FIX-B2: analyze 重置 counter）
 */

import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parsePage } from "./utils/html-parser.ts";
import { type CrossResponse, renderConsole } from "./utils/result-formatter.ts";

// ============================================================================
// §2 — 常量
// ============================================================================

const PROXY_URL = "http://127.0.0.1:3047";
const SEARCHES_PER_BATCH = 3; // 硬性批次：每次搜索申请必须执行3轮搜索
const SEARCH_TIMEOUT_MS = 20_000;
const FETCH_TIMEOUT_MS = 10_000;

/** 模块级搜索计数器（每次话题切换时在 analyze 模式重置，见 §6 FIX-B2） */
let searchCountThisTopic = 0;

const DEFAULT_HEADERS: Record<string, string> = {
	"User-Agent":
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
	"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

const URL_RE = /^https?:\/\//i;

// ============================================================================
// §3 — 查询意图分类 + 关键词优化（analyzeQuery）
// ============================================================================

interface QueryAngle {
	angle: string;
	query: string;
	engines: string[];
	reason: string;
}

interface QueryAnalysis {
	original: string;
	intent: "news" | "technical" | "factual" | "academic" | "mixed";
	intentLabel: string;
	angles: QueryAngle[];
	strategy: string;
}

function classifyIntent(query: string): { intent: QueryAnalysis["intent"]; label: string } {
	const q = query.toLowerCase();
	if (/今日|昨天|本周|月|月|年 最新|刚刚|局势|动态|战况|收盘|开盘|新闻|报道/.test(q)) {
		return { intent: "news", label: "新闻查询" };
	}
	if (/研究|论文|学术|分析|报告|数据|统计|调查|数据来源/.test(q)) {
		return { intent: "academic", label: "学术研究" };
	}
	if (/怎么|如何|教程|文档|api|sdk|github|代码|配置|安装|部署|技术|实现|原理/.test(q)) {
		return { intent: "technical", label: "技术文档" };
	}
	if (/是什么|谁|哪个|多少|为什么|为何|什么叫|定义/.test(q)) {
		return { intent: "factual", label: "事实核查" };
	}
	return { intent: "mixed", label: "综合查询" };
}

function translateToEn(query: string): string {
	const dict: Record<string, string> = {
		江苏: "Jiangsu",
		足球: "football soccer",
		联赛: "league",
		美国: "United States US",
		中国: "China",
		经济: "economy economic",
		技术: "technology",
		人工智能: "AI artificial intelligence",
		研究: "research study",
		战争: "war conflict",
	};
	let result = query;
	for (const [cn, en] of Object.entries(dict)) {
		result = result.replace(new RegExp(cn, "g"), en);
	}
	return result;
}

function optimizeKeywords(original: string, intent: QueryAnalysis["intent"]): QueryAngle[] {
	const angles: QueryAngle[] = [];

	angles.push({
		angle: "原始查询",
		query: original,
		engines: ["cross"],
		reason: "直接使用原始关键词，三引擎并行，验证基础覆盖",
	});

	if (intent === "news") {
		const year = new Date().getFullYear();
		angles.push(
			{
				angle: "官方来源约束",
				query: `${original} ${year}年`,
				engines: ["cross"],
				reason: "限定官方媒体，过滤自媒体噪音",
			},
			{
				angle: "补充角度",
				query: `${original} 官方发布 ${year}`,
				engines: ["exa", "tavily"],
				reason: "扩大覆盖，补充 Exa 的深度内容",
			},
		);
	} else if (intent === "technical") {
		const enKeywords = translateToEn(original);
		angles.push(
			{
				angle: "英文技术文档",
				query: `${original} ${enKeywords} documentation`,
				engines: ["exa"],
				reason: "英文技术内容更丰富，Exa 擅长深度文档",
			},
			{
				angle: "官方文档",
				query: `${original} official docs OR github`,
				engines: ["exa", "tavily"],
				reason: "GitHub + 官方文档，技术问题最权威来源",
			},
		);
	} else if (intent === "factual") {
		const parts = original.split(/\s+/).filter(Boolean);
		if (parts.length > 1) {
			angles.push(
				{
					angle: "精简关键词",
					query: parts.slice(0, 2).join(" "),
					engines: ["cross"],
					reason: "用核心词搜索，减少干扰",
				},
				{
					angle: "扩展描述",
					query: `${original} 定义 解释 来源`,
					engines: ["exa"],
					reason: "扩展为完整问题，获取更准确的定义类内容",
				},
			);
		} else {
			angles.push(
				{
					angle: "加后缀",
					query: `${original} 是什么`,
					engines: ["cross"],
					reason: "转换为完整问句，提升搜索引擎理解",
				},
				{
					angle: "英文对照",
					query: `${original} ${translateToEn(original)}`,
					engines: ["exa"],
					reason: "中英双语覆盖，扩大召回",
				},
			);
		}
	} else if (intent === "academic") {
		angles.push(
			{
				angle: "学术数据库",
				query: `${original} site:arxiv.org OR site:pubmed.ncbi.nlm.nih.gov`,
				engines: ["exa"],
				reason: "优先从学术数据库召回，权威性最高",
			},
			{
				angle: "中文学术",
				query: `${original} 论文 研究 报告`,
				engines: ["tavily", "exa"],
				reason: "中文学术内容补充，覆盖国内研究",
			},
		);
	} else {
		angles.push(
			{
				angle: "精简关键词",
				query: original.split(/\s+/).slice(0, 2).join(" "),
				engines: ["cross"],
				reason: "用核心词验证，避免长句搜索漂移",
			},
			{
				angle: "扩展角度",
				query: `${original} 最新动态 分析`,
				engines: ["tavily"],
				reason: "Tavily 擅长新闻和深度报道，补充动态视角",
			},
		);
	}

	angles.push({
		angle: "直接指定 URL（兜底）",
		query: "直接抓取已知权威 URL，或用 AnySearch 匿名兜底",
		engines: ["anysearch"],
		reason: "AnySearch 无需 API key，作为最后的兜底手段",
	});

	return angles;
}

function renderAnalysis(analysis: QueryAnalysis): string {
	const lines: string[] = [];
	lines.push("**查询分析报告**\n");
	lines.push(`原始输入：${analysis.original}`);
	lines.push(`查询类型：${analysis.intentLabel}\n`);
	lines.push("**搜索策略建议**\n");

	for (let i = 0; i < analysis.angles.length; i++) {
		const a = analysis.angles[i];
		const num = `${i + 1}`.padStart(2, " ");
		lines.push(`  ${num}. 【${a.angle}】`);
		lines.push(`      关键词：${a.query}`);
		lines.push(`      引擎：${a.engines.join(" / ")}`);
		lines.push(`      说明：${a.reason}`);
		lines.push("");
	}
	lines.push(`**整体策略**：${analysis.strategy}`);
	return lines.join("\n");
}

function analyzeQuery(input: string): QueryAnalysis {
	const { intent, label } = classifyIntent(input);
	const angles = optimizeKeywords(input, intent);

	let strategy: string;
	if (intent === "news") {
		strategy = "先用【原始查询】全面撒网，如有需要用【官方来源约束】精确召回。新闻类内容优先新华网、Reuters、AP。";
	} else if (intent === "technical") {
		strategy = "先用【英文技术文档】召回深度内容，再用【GitHub】找实践案例。技术文档内容 Exa 最优。";
	} else if (intent === "factual") {
		strategy = "先用【精简关键词】快速定位，再用【扩展描述】获取定义类内容。如结果分散，用【英文对照】扩大召回。";
	} else if (intent === "academic") {
		strategy = "优先【学术数据库】召回，权威性最高。再用【中文学术】补充国内研究。";
	} else {
		strategy = "先用【原始查询】快速验证方向，如有不足用【精简关键词】和【扩展角度】交替探索。最多 3 次搜索探索。";
	}

	return { original: input, intent, intentLabel: label, angles, strategy };
}

// ============================================================================
// §4 — 实际搜索（doSearch）
// ============================================================================

interface ProxyCrossResponse {
	query?: string;
	sources?: {
		engine?: string;
		count?: number;
		trustedCount?: number;
		filteredCount?: number;
		latencyMs?: number;
		error?: string;
	}[];
	firmed?: {
		title?: string;
		url?: string;
		snippet?: string;
		source?: string;
		authorityScore?: number;
		confidence?: string;
		citingEngines?: string[];
	}[];
	supported?: {
		title?: string;
		url?: string;
		snippet?: string;
		source?: string;
		authorityScore?: number;
		confidence?: string;
		citingEngines?: string[];
	}[];
	unique?: {
		title?: string;
		url?: string;
		snippet?: string;
		source?: string;
		authorityScore?: number;
		confidence?: string;
		citingEngines?: string[];
	}[];
	consensusUrls?: string[];
	perEngineResults?: {
		engine?: string;
		results?: {
			title?: string;
			url?: string;
			snippet?: string;
			source?: string;
			authorityScore?: number;
			confidence?: string;
			citingEngines?: string[];
		}[];
		totalFound?: number;
		trustedFound?: number;
		error?: string;
	}[];
	warnings?: string[];
	engineCount?: number;
	totalEngines?: number;
	totalRaw?: number;
	trustedTotal?: number;
	totalFiltered?: number;
}

function normalizeProxyResponse(raw: ProxyCrossResponse): CrossResponse {
	return {
		query: raw.query ?? "",
		sources: (raw.sources ?? []).map((s) => ({
			engine: s?.engine ?? "unknown",
			count: s?.count ?? 0,
			trustedCount: s?.trustedCount ?? 0,
			filteredCount: s?.filteredCount ?? 0,
			latencyMs: s?.latencyMs ?? 0,
			error: s?.error,
		})),
		firmed: (raw.firmed ?? []).map((r) => ({
			title: r.title ?? "",
			url: r.url ?? "",
			snippet: r.snippet ?? "",
			source: r.source ?? "",
			authorityScore: r.authorityScore ?? 0,
			confidence: (r.confidence ?? "low") as "high" | "medium" | "low",
			citingEngines: r.citingEngines ?? [],
		})),
		supported: (raw.supported ?? []).map((r) => ({
			title: r.title ?? "",
			url: r.url ?? "",
			snippet: r.snippet ?? "",
			source: r.source ?? "",
			authorityScore: r.authorityScore ?? 0,
			confidence: (r.confidence ?? "low") as "high" | "medium" | "low",
			citingEngines: r.citingEngines ?? [],
		})),
		unique: (raw.unique ?? []).map((r) => ({
			title: r.title ?? "",
			url: r.url ?? "",
			snippet: r.snippet ?? "",
			source: r.source ?? "",
			authorityScore: r.authorityScore ?? 0,
			confidence: (r.confidence ?? "low") as "high" | "medium" | "low",
			citingEngines: r.citingEngines ?? [],
		})),
		consensusUrls: raw.consensusUrls ?? [],
		perEngineResults: (raw.perEngineResults ?? []).map((eng) => ({
			engine: eng.engine ?? "unknown",
			results: (eng.results ?? []).map((r) => ({
				title: r.title ?? "",
				url: r.url ?? "",
				snippet: r.snippet ?? "",
				source: r.source ?? "",
				authorityScore: r.authorityScore ?? 0,
				confidence: (r.confidence ?? "low") as "high" | "medium" | "low",
				citingEngines: r.citingEngines ?? [],
			})),
			totalFound: eng.totalFound ?? 0,
			trustedFound: eng.trustedFound ?? 0,
			error: eng.error,
		})),
		warnings: raw.warnings ?? [],
		engineCount: raw.engineCount ?? 0,
		totalEngines: raw.totalEngines ?? 0,
		totalRaw: raw.totalRaw ?? 0,
		trustedTotal: raw.trustedTotal ?? 0,
		totalFiltered: raw.totalFiltered ?? 0,
	};
}

async function doSearch(query: string): Promise<string> {
	let response: Response;
	try {
		const controller = new AbortController();
		const tid = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
		response = await fetch(`${PROXY_URL}/search/cross`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ query, num: 5 }),
			signal: controller.signal,
		});
		clearTimeout(tid);
	} catch (err) {
		if (err instanceof Error && err.name === "AbortError") {
			throw new Error(
				`搜索超时（${SEARCH_TIMEOUT_MS / 1000}s），请确认 proxy 已启动：\n` + `cd ${projectRoot()} && ./start.sh`,
			);
		}
		throw new Error(`搜索请求失败：${err instanceof Error ? err.message : String(err)}`);
	}

	if (!response.ok) {
		throw new Error(`搜索服务错误：HTTP ${response.status} ${response.statusText}`);
	}

	let json: unknown;
	try {
		json = await response.json();
	} catch {
		throw new Error("搜索服务返回了无效的 JSON");
	}

	const data = normalizeProxyResponse(json as ProxyCrossResponse);
	return renderConsole(data, { summaryOnly: true });
}

// ============================================================================
// §4b — URL 抓取（fetchUrl）
// ============================================================================

async function fetchUrl(input: string): Promise<string> {
	let response: Response;
	try {
		const controller = new AbortController();
		const tid = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
		response = await fetch(input, { headers: DEFAULT_HEADERS, signal: controller.signal });
		clearTimeout(tid);
	} catch (err) {
		if (err instanceof Error && err.name === "AbortError") {
			throw new Error(`获取超时（${FETCH_TIMEOUT_MS / 1000}s）：${input}`);
		}
		throw new Error(`网络请求失败：${err instanceof Error ? err.message : String(err)}`);
	}

	if (!response.ok) {
		throw new Error(`HTTP ${response.status} ${response.statusText}：${input}`);
	}

	const ct = response.headers.get("content-type") ?? "";
	if (!ct.includes("text/html")) {
		throw new Error(`非 HTML 页面（${ct}），仅支持 HTML`);
	}

	const html = await response.text();
	const parsed = parsePage(html);

	const lines: string[] = [];
	lines.push(`**${parsed.title || "（无标题）"}**`);
	if (parsed.description) lines.push(`_${parsed.description}_`);
	if (parsed.isSPA) lines.push("[!] JS 渲染页面，内容可能不完整");
	lines.push("");
	lines.push(`[link] ${input}`);
	if (parsed.content) {
		const excerpt = parsed.content.trim().slice(0, 600);
		lines.push("", excerpt + (parsed.content.length > 600 ? "…" : ""));
	}
	return lines.join("\n");
}

// ============================================================================
// §5 — session_start: proxy auto-start（含 FIX-B1）
// ============================================================================
// FIX-B1: TCP 端口探测，不发 HTTP 请求，不触发 search counter

/** 读取项目根目录下的 VERSION 文件（如果存在） */
function readVersion(): string {
	if (process.env.ENTERPRISE_MVP_VERSION) return process.env.ENTERPRISE_MVP_VERSION;
	try {
		const extRoot = dirname(fileURLToPath(import.meta.url));
		const projectRoot = dirname(dirname(extRoot));
		return readFileSync(`${projectRoot}/VERSION`, "utf-8").trim();
	} catch {
		return "unknown";
	}
}

/** 项目根目录：extensions/..  */
function projectRoot(): string {
	const extRoot = dirname(fileURLToPath(import.meta.url));
	return dirname(dirname(extRoot));
}

function setupSession(pi: ExtensionAPI): void {
	// FIX-RPC-1: RPC 模式下,PI 启动时会 `await emit("session_start")`,
	// 如果 handler 内部 await pi.exec,在 RPC 模式下可能 hang(无 TUI
	// 上下文 + timeout 不 kill 子进程),导致 PI 永远进不到 RPC 命令
	// 循环,后续 setModel / prompt 全部排队不处理 → 180 秒超时。
	// 解决:handler 本身保持 sync,内部 body 用 void 异步 fire-and-forget。
	pi.on("session_start", () => {
		void (async () => {
			// 重置搜索计数器（新对话开始）
			searchCountThisTopic = 0;

			// ── 读取版本号并打印启动横幅 ───────────────────────────
			const version = readVersion();
			try {
				console.log(`\n╔═══════════════════════════════════════════════════════════╗`);
				console.log(`${`║  enterprise-mvp  v${version}`.padEnd(58)}║`);
				console.log(`╚═══════════════════════════════════════════════════════════╝\n`);
			} catch {
				/* ignore */
			}

			// FIX-B1: proxy 在线检测（TCP 端口探测，< 200ms）
			// 不发 HTTP 请求，不触发任何搜索逻辑，不 warm up 引擎
			// macOS / Linux 兼容：nc -z 即刻返回端口状态
			try {
				await pi.exec("bash", ["-c", "nc -z 127.0.0.1 3047 && exit 0 || exit 1"], { timeout: 2_000 });
				return; // proxy 在线
			} catch {
				/* proxy 未启动，尝试 screen 拉起 */
			}

			// proxy 未启动，screen 拉起
			try {
				const root = projectRoot();
				await pi.exec(
					"bash",
					[
						"-c",
						`cd ${root}/proxy && ` +
							"screen -dmS enterprise-mvp-proxy bash -c " +
							"'exec node --import tsx/esm server.ts >> /tmp/enterprise-mvp-proxy.log 2>&1'",
					],
					{ timeout: 8_000 },
				);
			} catch {
				/* 启动失败，连接错误在实际调用时再抛 */
			}
		})();
	});
}

// ============================================================================
// §6 — 统一工具注册（query，含 FIX-B2）
// ============================================================================
// FIX-B2: analyze 模式重置 counter，每次话题切换后新一轮搜索从第 1 轮开始

export default function (pi: ExtensionAPI): void {
	setupSession(pi);

	pi.registerTool({
		name: "query",
		label: "查询",
		description:
			"两阶段查询工具：分析模式（优化搜索词） + 搜索模式（执行实际搜索）。\n" +
			"输入含 URL → 抓取页面内容；输入为文字 → 分析意图 + 生成优化关键词 或执行搜索。\n" +
			"适用于：实时事实核查、技术文档搜索、多源信息汇总。",

		promptSnippet: "查询: 分析搜索意图 + 优化关键词 + 执行搜索（两阶段）",

		promptGuidelines: [
			// 两阶段协议：analyze（意图分析 + 关键词优化）→ search（实际搜索），如此循环 3 次后停止
			"keyword search → query(mode='analyze') 分析意图，再 query(mode='search', query='...') 执行搜索",
			"URL input → fetch 模式，忽略 mode 参数，直接抓取页面",
			"3 轮搜索过程中：仅输出精简摘要（可信统计 + 引擎状态 + 每引擎最优标题）",
			"3 轮搜索完成后：整合结果，输出结构化综合报告（每个结论标注来源 URL + 发布日期）",
			"Never dump raw HTML — always structured output",
		],

		parameters: {
			type: "object",
			properties: {
				input: {
					type: "string",
					description:
						"查询内容：\n" +
						"  URL（https://...）— 直接抓取页面，返回结构化摘要\n" +
						"  文字/关键词 — 根据 mode 执行分析或搜索",
				},
				mode: {
					type: "string",
					description:
						"执行模式：\n" +
						"  auto    — 自动判断（默认，URL→fetch，关键词→analyze）\n" +
						"  analyze — 意图分析 + 关键词优化，不触发实际搜索\n" +
						"  search  — 执行实际三引擎搜索（用优化后的关键词）",
					default: "auto",
				},
				query: {
					type: "string",
					description: "搜索关键词（mode=search 时使用，analyze 模式下自动从 input 提取）",
				},
			},
			required: ["input"],
		},

		async execute(
			_toolCallId: string,
			params: { input: string; mode?: string; query?: string },
			_signal: AbortSignal | undefined,
			_onUpdate: unknown,
			_ctx: ExtensionContext,
		): Promise<{ content: { type: "text"; text: string }[]; details: unknown }> {
			const { input, mode = "auto", query: explicitQuery } = params;

			// URL 优先：任何含 http(s) 的输入直接抓取，不走分析
			if (URL_RE.test(input.trim())) {
				const result = await fetchUrl(input.trim());
				return { content: [{ type: "text", text: result }], details: { type: "url_fetch", input } };
			}

			// §3 — 分析模式（含 FIX-B2: 重置 counter）
			if (mode === "analyze" || (mode === "auto" && !explicitQuery)) {
				// FIX-B2: 新话题开始，重置计数器
				searchCountThisTopic = 0;

				const analysis = analyzeQuery(input.trim());
				const rendered = renderAnalysis(analysis);
				return {
					content: [{ type: "text", text: rendered }],
					details: { type: "analyze", analysis },
				};
			}

			// §4 — 搜索模式：实际三引擎搜索
			const searchQuery = explicitQuery?.trim() || input.trim();

			// 硬性上限检查（代码层面，不依赖 LLM 自觉）
			searchCountThisTopic++;
			if (searchCountThisTopic > SEARCHES_PER_BATCH) {
				return {
					content: [
						{
							type: "text",
							text: `[完成] 3 轮搜索已完成。请基于三轮结果整理输出综合报告。`,
						},
					],
					details: { type: "search_blocked", reason: "max_searches_reached" },
				};
			}

			const result = await doSearch(searchQuery);
			return {
				content: [{ type: "text", text: result }],
				details: { type: "search", query: searchQuery, original: input },
			};
		},
	});

	// 确保 query + fetch 工具在 prompt 中激活
	pi.on("session_start", () => {
		const current = pi.getActiveTools();
		const tools = ["query", "fetch"];
		const toAdd = tools.filter((t) => !current.includes(t));
		if (toAdd.length > 0) {
			pi.setActiveTools([...current, ...toAdd]);
		}
	});
}
