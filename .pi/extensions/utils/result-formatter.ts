/**
 * result-formatter — 搜索结果专业呈现引擎
 *
 * §1 — 类型
 * §2 — 权威分 → 标签
 * §3 — Markdown 渲染
 * §4 — HTML 渲染
 * §5 — Console 彩色渲染
 */

// ============================================================================
// §1 — 类型
// ============================================================================

export interface SearchResult {
	title: string;
	url: string;
	snippet: string;
	source: string;
	authorityScore: number;
	confidence: "high" | "medium" | "low";
	citingEngines: string[];
}

export interface Source {
	engine: string;
	count: number;
	trustedCount: number;
	filteredCount: number;
	latencyMs: number;
	error?: string;
}

export interface CrossResponse {
	query: string;
	sources: Source[];
	/** 合并后的高置信结果（3引擎共识） */
	firmed: SearchResult[];
	/** 合并后的中置信结果（2引擎共识） */
	supported: SearchResult[];
	/** 合并后的单引擎结果 */
	unique: SearchResult[];
	consensusUrls: string[];
	warnings: string[];
	engineCount: number;
	totalEngines: number;
	totalRaw: number;
	trustedTotal: number;
	totalFiltered: number;
	/** 各引擎独立结果（未合并，用于「先分后合」分析） */
	perEngineResults: PerEngineResult[];
}

export interface PerEngineResult {
	engine: string;
	results: SearchResult[]; // 该引擎的评分后结果
	totalFound: number; // 该引擎总返回数
	trustedFound: number; // 进入白名单的数量
	error?: string;
}

// ============================================================================
// §2 — 权威分 → 标签
// ============================================================================

export function scoreLabel(score: number): { text: string; tier: string } {
	if (score >= 10) return { text: "Tier 1", tier: "学术/通讯社" };
	if (score >= 9) return { text: "Tier 2", tier: "权威媒体" };
	if (score >= 8) return { text: "Tier 3", tier: "科技/核查" };
	if (score >= 7) return { text: "Tier 4", tier: "权威中文" };
	if (score >= 6) return { text: "Tier 5", tier: "国际组织" };
	return { text: "—", tier: "—" };
}

// ============================================================================
// §3 — Markdown
// ============================================================================

export function renderMarkdown(data: CrossResponse): string {
	const { query, firm, supported, unique } = data;
	const all = { firm, supported, unique } as const;
	const lines: string[] = [];

	// 头部
	lines.push(`# 搜索报告：${query}`);
	lines.push("");
	lines.push(`> **查询时间**：${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`);
	lines.push(`> **数据来源**：${data.engineCount} / ${data.totalEngines} 引擎成功`);
	lines.push(
		`> **结果统计**：原始 ${data.totalRaw} 条 → 官方可信 ${data.trustedTotal} 条（过滤 ${data.totalFiltered} 条非官方来源）`,
	);
	lines.push("");

	// 警告
	if ((data.warnings ?? []).length > 0) {
		lines.push("## [!] 引擎警告");
		for (const w of data.warnings ?? []) lines.push(`- ${w}`);
		lines.push("");
	}

	// 信任度说明表
	lines.push("## 信任度分级说明");
	lines.push("");
	lines.push("| 级别 | 条件 | 说明 | 建议 |");
	lines.push("|------|------|------|------|");
	lines.push("| **[高] 高置信** | 3 引擎共识 | 同一权威来源被三个独立引擎同时引用 | **可直接引用** |");
	lines.push("| **[中] 中置信** | 2 引擎共识 | 同一来源被两个引擎引用 | 参考引用 |");
	lines.push("| **[低] 需验证** | 单引擎 | 仅一个引擎返回，来源未经交叉验证 | **谨慎对待** |");
	lines.push("");

	// 结果章节
	const sections: { key: keyof typeof all; marker: string; label: string; desc: string }[] = [
		{
			key: "firm",
			marker: "[高]",
			label: "高置信结果（直接引用）",
			desc: "3 个独立搜索引擎共同指向，信任度最高",
		},
		{
			key: "supported",
			marker: "[中]",
			label: "中置信结果（参考引用）",
			desc: "2 个搜索引擎共同指向，信任度中等",
		},
		{
			key: "unique",
			marker: "[低]",
			label: "需验证结果（谨慎对待）",
			desc: "单引擎返回，建议交叉核实后使用",
		},
	];

	for (const section of sections) {
		const results = all[section.key] ?? [];
		if (results.length === 0) continue;

		lines.push(`## ${section.marker} ${section.label}`);
		lines.push(`*${section.desc}*`);
		lines.push("");

		for (const r of results) {
			const { text: tierText, tier: _tier } = scoreLabel(r.authorityScore);
			lines.push(`### ${r.title}`);
			lines.push("");
			lines.push("| 项目 | 内容 |");
			lines.push("|------|------|");
			lines.push(`| **来源** | ${r.source} |`);
			lines.push(`| **权威等级** | [${tierText}] ${_tier}（${r.authorityScore}分）|`);
			lines.push(`| **置信度** | ${section.marker} ${r.confidence} |`);
			lines.push(`| **引用引擎** | ${r.citingEngines.join(" / ")} |`);
			lines.push(`| **链接** | [${r.url}](${r.url}) |`);
			lines.push("");
			lines.push(`> ${r.snippet.length > 200 ? `${r.snippet.substring(0, 200)}…` : r.snippet}`);
			lines.push("");
		}
	}

	// 引擎统计
	lines.push("## 引擎统计");
	lines.push("");
	lines.push("| 引擎 | 原始结果 | 官方可信 | 过滤 | 延迟 | 状态 |");
	lines.push("|------|---------|---------|------|------|------|");
	for (const s of data.sources) {
		const status = s.error ? `ERR ${s.error.length > 20 ? `${s.error.substring(0, 20)}…` : s.error}` : "OK";
		lines.push(
			`| ${s.engine} | ${s.count} | ${s.trustedCount} | ${s.filteredCount} | ${s.latencyMs}ms | ${status} |`,
		);
	}
	lines.push("");

	// 共识 URL
	if ((data.consensusUrls ?? []).length > 0) {
		lines.push("## 共识 URL（溯源）");
		lines.push("");
		for (const url of data.consensusUrls) lines.push(`- ${url}`);
		lines.push("");
	}

	// 底部
	lines.push("---");
	lines.push(`*本报告由 enterprise-mvp 企业级 Agent 生成。结果经过官方可信源白名单过滤，信任度经三引擎交叉验证。*`);
	lines.push(`*数据截至：${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}*`);

	return lines.join("\n");
}

// ============================================================================
// §4 — HTML
// ============================================================================

export function renderHtml(data: CrossResponse): string {
	const { query } = data;

	const renderCard = (r: SearchResult, label: string, color: string): string => {
		const { text: tierText, tier: _tier } = scoreLabel(r.authorityScore);
		const snippet = r.snippet.length > 300 ? `${r.snippet.substring(0, 300)}…` : r.snippet;
		return `
    <div class="result-card">
      <div class="result-header">
        <span class="confidence-badge" style="background:${color}">${label}</span>
        <span class="score-badge">${tierText} · ${r.authorityScore}分</span>
        <span class="source-tag">${r.source}</span>
      </div>
      <h3 class="result-title"><a href="${r.url}" target="_blank">${r.title}</a></h3>
      <p class="result-snippet">${snippet}</p>
      <div class="result-meta">
        <span class="meta-item">类别：${_tier}</span>
        <span class="meta-item">来源：${r.citingEngines.join(", ")}</span>
        <a class="result-link" href="${r.url}" target="_blank">查看原文 →</a>
      </div>
    </div>`;
	};

	const firmCards = data.firmed.map((r) => renderCard(r, "高置信", "#dc2626")).join("");
	const supportCards = data.supported.map((r) => renderCard(r, "中置信", "#d97706")).join("");
	const uniqueCards = data.unique.map((r) => renderCard(r, "需验证", "#16a34a")).join("");

	const sourceRows = data.sources
		.map((s) => {
			const ok = !s.error;
			return `<tr>
      <td>${s.engine}</td><td>${s.count}</td><td>${s.trustedCount}</td>
      <td>${s.filteredCount}</td><td>${s.latencyMs}ms</td>
      <td class="${ok ? "status-ok" : "status-err"}">${ok ? "OK" : `ERR ${(s.error ?? "").substring(0, 20)}`}</td>
    </tr>`;
		})
		.join("");

	const warningHtml =
		data.warnings?.length > 0
			? data.warnings.map((w) => `<div class="warning-item">[!] ${w}</div>`).join("")
			: `<div class="warning-item">[OK] 所有引擎正常</div>`;

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${query} — 搜索报告</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:900px;margin:0 auto;padding:40px 20px}
  .report-header{background:linear-gradient(135deg,#1e293b,#0f172a);border:1px solid #334155;border-radius:16px;padding:32px;margin-bottom:32px}
  .report-title{font-size:24px;font-weight:700;color:#f8fafc;margin-bottom:8px}
  .report-subtitle{color:#94a3b8;font-size:14px}
  .stats-row{display:flex;gap:24px;margin-top:24px;flex-wrap:wrap}
  .stat-item{background:#1e293b;border-radius:12px;padding:16px 20px;min-width:120px}
  .stat-num{font-size:28px;font-weight:700}
  .stat-num.green{color:#4ade80}.stat-num.yellow{color:#fbbf24}.stat-num.red{color:#f87171}
  .stat-label{font-size:12px;color:#64748b;margin-top:4px}
  .warning-box{background:#1e1b0e;border:1px solid #854d0e;border-radius:12px;padding:16px;margin-bottom:32px}
  .warning-item{color:#fbbf24;font-size:13px;margin-bottom:4px}
  .section{margin-bottom:40px}
  .section-label{font-size:18px;font-weight:600;margin-bottom:16px;padding-bottom:8px;border-bottom:2px solid #1e293b}
  .section-firm .section-label{color:#f87171;border-color:#7f1d1d}
  .section-support .section-label{color:#fbbf24;border-color:#713f12}
  .section-unique .section-label{color:#4ade80;border-color:#14532d}
  .result-card{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:20px;margin-bottom:16px;transition:border-color .2s}
  .result-card:hover{border-color:#475569}
  .result-header{display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap}
  .confidence-badge{color:#fff;font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px}
  .score-badge{background:#0f172a;border:1px solid #334155;color:#94a3b8;font-size:11px;padding:3px 8px;border-radius:6px}
  .source-tag{color:#64748b;font-size:12px}
  .result-title{font-size:16px;font-weight:600;margin-bottom:10px;line-height:1.4}
  .result-title a{color:#60a5fa;text-decoration:none}
  .result-title a:hover{text-decoration:underline}
  .result-snippet{color:#94a3b8;font-size:13px;line-height:1.6;margin-bottom:12px}
  .result-meta{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
  .meta-item{color:#64748b;font-size:12px}
  .result-link{color:#60a5fa;font-size:12px;text-decoration:none;margin-left:auto}
  .result-link:hover{text-decoration:underline}
  .table-wrap{background:#1e293b;border:1px solid #334155;border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{background:#0f172a;color:#94a3b8;font-weight:600;padding:12px 16px;text-align:left}
  td{padding:10px 16px;border-top:1px solid #1e293b;color:#cbd5e1}
  tr:hover td{background:#0f172a}
  .status-ok{color:#4ade80}.status-err{color:#f87171}
  .footer{text-align:center;color:#475569;font-size:12px;margin-top:40px;padding-top:20px;border-top:1px solid #1e293b}
  @media(max-width:600px){.stats-row{gap:12px}.stat-item{min-width:100px;padding:12px 14px}.stat-num{font-size:22px}}
</style>
</head>
<body>
<div class="container">
  <div class="report-header">
    <div class="report-title">搜索报告：${query}</div>
    <div class="report-subtitle">${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} · enterprise-mvp 企业级 Agent</div>
    <div class="stats-row">
      <div class="stat-item"><div class="stat-num green">${data.trustedTotal}</div><div class="stat-label">官方可信结果</div></div>
      <div class="stat-item"><div class="stat-num yellow">${data.totalFiltered}</div><div class="stat-label">非官方过滤</div></div>
      <div class="stat-item"><div class="stat-num">${data.engineCount}/${data.totalEngines}</div><div class="stat-label">引擎在线</div></div>
      <div class="stat-item"><div class="stat-num green">${data.firmed.length}</div><div class="stat-label">高置信</div></div>
      <div class="stat-item"><div class="stat-num yellow">${data.supported.length}</div><div class="stat-label">中置信</div></div>
    </div>
  </div>
  <div class="warning-box">${warningHtml}</div>
  ${data.firmed.length > 0 ? `<div class="section section-firm"><div class="section-label">[高] 高置信结果（可直接引用）</div>${firmCards}</div>` : ""}
  ${data.supported.length > 0 ? `<div class="section section-support"><div class="section-label">[中] 中置信结果（参考引用）</div>${supportCards}</div>` : ""}
  ${data.unique.length > 0 ? `<div class="section section-unique"><div class="section-label">[低] 需验证结果（谨慎对待）</div>${uniqueCards}</div>` : ""}
  <div class="section">
    <div class="section-label">引擎统计</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>引擎</th><th>原始</th><th>可信</th><th>过滤</th><th>延迟</th><th>状态</th></tr></thead>
        <tbody>${sourceRows}</tbody>
      </table>
    </div>
  </div>
  <div class="footer">enterprise-mvp 搜索报告 · 结果经官方可信源白名单过滤 · 三引擎交叉验证</div>
</div>
</body>
</html>`;
}

// ============================================================================
// ============================================================================
// §5 — Console（企业级精简 CLI — 参考 rg/ls 风格，每条 1-2 行）
// ============================================================================

/**
 * 两阶段呈现引擎：
 *   Stage 1 — 各引擎独立结果（先看各引擎分别找到了什么）
 *   Stage 2 — 合并共识结果（再看三轮印证后的最终答案）
 *
 * 核心原则：先「分」后「合」，LLM 必须先看各引擎结果再形成结论，
 * 避免直接将合并结果当真理，避免跨赛季/跨日期内容被混用。
 */
export function renderConsole(data: CrossResponse, opts?: { summaryOnly?: boolean }): string {
	const lines: string[] = [];

	// ── 头部 ────────────────────────────────────────────────
	lines.push(`查询：${data.query ?? "(无查询词)"}`);
	const trustedTotal = typeof data.trustedTotal === "number" ? data.trustedTotal : 0;
	const totalFiltered = typeof data.totalFiltered === "number" ? data.totalFiltered : 0;
	const engineCount = typeof data.engineCount === "number" ? data.engineCount : 0;
	const totalEngines = typeof data.totalEngines === "number" ? data.totalEngines : 0;
	lines.push(`  ${trustedTotal} 条可信 · ${totalFiltered} 条过滤 · ${engineCount}/${totalEngines} 引擎`);

	for (const s of data.sources ?? []) {
		const status = s.error ? `!${s.error?.substring(0, 50)}` : "ok";
		lines.push(`  ${s.engine.padEnd(10)} ${s.trustedCount}/${s.count}可信 · ${s.latencyMs}ms · ${status}`);
	}

	for (const w of data.warnings ?? []) lines.push(`  ! ${w}`);

	// ── Stage 1: 各引擎独立结果（仅 summaryOnly=false 时显示）──
	// 关键：LLM 在形成结论前，必须先评估每个引擎各自找到了什么。
	// 不同引擎找到不同文章 ≠ 矛盾，而是互相补充。
	if (!opts?.summaryOnly && data.perEngineResults && data.perEngineResults.length > 0) {
		lines.push("");
		lines.push("【各引擎独立结果】");
		lines.push("  （提示：不同引擎找到不同文章是正常的，说明覆盖面广。请分别阅读后再形成结论。）");
		lines.push("");

		for (const eng of data.perEngineResults) {
			if (eng.error) {
				lines.push(`  ${eng.engine}: ERR ${eng.error}`);
				continue;
			}
			if (eng.results.length === 0) {
				lines.push(`  ${eng.engine}: ! 无白名单结果（${eng.trustedFound}/${eng.totalFound}条被过滤）`);
				continue;
			}

			lines.push(`  ◆ ${eng.engine}（${eng.trustedFound}/${eng.totalFound}条可信）`);

			for (let i = 0; i < eng.results.length; i++) {
				const r = eng.results[i];
				const { text: tierText } = scoreLabel(r.authorityScore ?? 0);
				const num = `${i + 1}`.padStart(2, " ");
				const title = (r.title ?? "(无标题)").substring(0, 55);
				// 截取 snippet 前 60 字符作为摘要提示
				const snippet = r.snippet ? ` → ${r.snippet.substring(0, 60).replace(/\n/g, " ")}` : "";

				lines.push(`    ${num}. ${title}`);
				lines.push(`        [${tierText}] ${snippet}`);
				lines.push(`        ${r.url}`);
			}
			lines.push("");
		}
	}

	// ── Stage 2: 合并共识结果 ───────────────────────────────
	// 仅当有跨引擎共识时显示，避免单一引擎结果被误认为「权威答案」
	const allMerged = [...data.firmed, ...data.supported];
	if (allMerged.length === 0) {
		// 无跨引擎共识时：显示各引擎最优结果（summaryOnly 模式下的折中方案）
		// 既不泄露太多细节，又给 LLM 足够的上下文形成判断
		const topFromEach = (data.perEngineResults ?? [])
			.filter((e) => !e.error && e.results.length > 0)
			.map((e) => e.results[0]); // 每引擎取最优结果

		if (topFromEach.length > 0) {
			lines.push("【候选结论】（各引擎最优结果，无跨引擎共识）");
			lines.push("  [!] 注意：以下为单引擎结果，未经交叉验证，结论需谨慎对待。");
			lines.push("  建议：若需深度分析，请切换到非 summaryOnly 模式读取完整结果。");
			lines.push("");
			for (const r of topFromEach) {
				const title = (r.title ?? "(无标题)").substring(0, 50);
				const snippet = r.snippet ? ` ${r.snippet.substring(0, 40).replace(/\n/g, " ")}` : "";
				lines.push(`  ◆ ${title}${snippet}`);
			}
		}
		lines.push("");
		return lines.join("\n");
	}

	lines.push("【合并结论】（跨引擎共识）");
	lines.push("  （以下为多引擎共同引用的结果，优先参考）");
	lines.push("");

	const sections: { label: string; marker: string; results: SearchResult[] }[] = [
		{ label: "高置信（3引擎共识）", marker: "[高]", results: data.firmed },
		{ label: "中置信（2引擎共识）", marker: "[中]", results: data.supported },
	];

	for (const section of sections) {
		if (section.results.length === 0) continue;
		lines.push(`  ${section.marker} ${section.label}`);

		for (let i = 0; i < section.results.length; i++) {
			const r = section.results[i];
			const { text: tierText } = scoreLabel(r.authorityScore ?? 0);
			const title = (r.title ?? "(无标题)").substring(0, 60);
			const num = `${i + 1}`.padStart(2, " ");
			// summaryOnly 模式下 snippet 缩短到 40 字符（完整报告在 Stage 3 输出）
			const maxSnippet = opts?.summaryOnly ? 40 : 80;
			const snippet = r.snippet ? `  ${r.snippet.substring(0, maxSnippet).replace(/\n/g, " ")}` : "";

			lines.push(`    ${num}. ${title}`);
			if (snippet) lines.push(`        ${snippet}`);
			lines.push(`        [${tierText}] 引用引擎：${(r.citingEngines ?? []).join(", ")}`);
			lines.push(`        ${r.url}`);
			lines.push("");
		}
	}

	if ((data.consensusUrls ?? []).length > 0) {
		lines.push(`  共识溯源:`);
		for (const url of data.consensusUrls) lines.push(`    - ${url}`);
	}

	lines.push("");
	return lines.join("\n");
}
