/**
 * §1 — 模块说明
 *
 * conversation store — 飞书会话上下文持久化。
 *
 * 存储模型：每条"用户×群"独立一份 JSON 文件，路径
 *   feishu-bot/data/conversations/<key>.json
 *   其中 key = `${chatType}:${chatId}:${senderId}`（见 makeKey）
 *
 * 写入策略：
 *   - 同一 key 的 read-modify-write 走内存 Promise 链串行化，避免并发覆盖
 *   - 24h idle 或 30 turns 任一触发即截断早期 turns
 *   - 图片消息只存 `[图片]` / `[图片: <caption>]` 占位符，bytes 不入历史
 *
 * 注入策略：formatHistory() 把 turns 拼成 prompt 的一段"## 历史对话"，按字符数
 * 粗估截断（80K 字符上限），给当前消息 + system prompt + 工具输出留缓冲。
 *
 * 错误处理：文件 IO 错误透传 caller——append 失败会让"记忆"丢失一次，
 * 不会让 pi 调用挂掉；load 失败就让当前轮当无历史处理。
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// ── §2 — Constants ─────────────────────────────────────────────────────────

/** 24h idle 后视为新会话（读时检查，stale 直接返回空）。 */
const IDLE_TTL_MS = 24 * 60 * 60 * 1000;

/** 单会话最多保留 turns 数；超过从最早的开始丢（硬上限，压缩失败的兜底）。 */
const MAX_TURNS = 30;

/** 注入到 pi prompt 的历史总字符数上限（粗估 token）。 */
const MAX_HISTORY_CHARS = 80_000;

/** 超过这个 turns 数就触发"压缩早期历史为摘要"。 */
const COMPRESS_THRESHOLD = 20;

/** 触发压缩时，把最旧的多少 turns 喂给 LLM 做摘要。 */
const COMPRESS_BATCH = 10;

// ── §3 — Types ─────────────────────────────────────────────────────────────

/** Turn 的发送方。`summary` 表示"早期对话的 LLM 摘要"，由 maybeCompress 写入。 */
export type Role = "user" | "assistant" | "summary";

/** 单条历史消息。content 是渲染后的纯文本（图片为占位符）。 */
export interface Turn {
	/** 消息角色。 */
	role: Role;
	/** 消息文本。 */
	content: string;
	/** ms timestamp. */
	ts: number;
}

/** 磁盘 JSON 序列化结构。与 on-disk schema 1:1 对应，不要随意改字段名。 */
interface ConvData {
	/** 原始 key（用于断文件 vs key 漂移时的对照，便于排查）。 */
	key: string;
	/** 按追加序排列的 turns（最早在前）。 */
	turns: Turn[];
	/** ms timestamp. */
	lastActive: number;
}

// ── §4 — Path resolution ───────────────────────────────────────────────────

/**
 * 解析 feishu-bot/data/conversations/ 路径。
 * 在 dev 模式（tsx 加载 .ts）下：src/conversation.ts → src/ → feishu-bot/
 * 在 prod 模式（node dist/server.js）下：dist/conversation.js → dist/ → feishu-bot/
 * 两种情况 dirname dirname 都拿到 feishu-bot 根，行为一致。
 */
function dataDir(): string {
	const here = path.dirname(fileURLToPath(import.meta.url));
	return path.join(path.dirname(here), "data", "conversations");
}

/** 把 key 里的非安全字符替换为 `_`，作为文件名使用。原始 key 仍存于 JSON 中。 */
export function sanitizeForFilename(key: string): string {
	return key.replace(/[^a-zA-Z0-9_.-]/g, "_");
}

// ── §5 — Lock ──────────────────────────────────────────────────────────────

/**
 * 同 key 的 load+write 串行化：避免两个并发请求读到同一份、互相覆盖。
 * 不同 key 之间不互锁。
 */
const locks = new Map<string, Promise<unknown>>();

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const prev = locks.get(key) ?? Promise.resolve();
	const next = prev.catch(() => undefined).then(fn);
	// store the (caught) follow-up so subsequent callers wait on us too
	locks.set(
		key,
		next.catch(() => undefined),
	);
	return next;
}

// ── §6 — Internal load (no lock) ───────────────────────────────────────────

function emptyConv(key: string): ConvData {
	return { key, turns: [], lastActive: Date.now() };
}

async function loadInternal(key: string): Promise<ConvData> {
	const file = path.join(dataDir(), `${sanitizeForFilename(key)}.json`);
	try {
		const raw = await fs.readFile(file, "utf8");
		const data = JSON.parse(raw) as ConvData;
		if (Date.now() - data.lastActive > IDLE_TTL_MS) {
			return emptyConv(key);
		}
		return data;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") {
			return emptyConv(key);
		}
		throw err;
	}
}

// ── §7 — Public API ────────────────────────────────────────────────────────

/** 拼出 per-user-per-group 风格的 key。 */
export function makeKey(chatType: "dm" | "group", chatId: string, senderId: string): string {
	return `${chatType}:${chatId}:${senderId}`;
}

/**
 * 读出当前会话。stale (24h idle) 会自动返回空 conv。
 * 读失败（除 ENOENT 外）会抛错，caller 决定是否降级为无历史。
 */
export async function load(key: string): Promise<ConvData> {
	return loadInternal(key);
}

/**
 * 追加一条 turn，自动截断到 MAX_TURNS，并写回磁盘。
 * 同 key 串行化；写失败抛错。
 */
export async function append(key: string, role: Role, content: string): Promise<void> {
	await withLock(key, async () => {
		const data = await loadInternal(key);
		data.turns.push({ role, content, ts: Date.now() });
		if (data.turns.length > MAX_TURNS) {
			data.turns = data.turns.slice(-MAX_TURNS);
		}
		data.lastActive = Date.now();
		const file = path.join(dataDir(), `${sanitizeForFilename(key)}.json`);
		await fs.mkdir(dataDir(), { recursive: true });
		await fs.writeFile(file, JSON.stringify(data, null, 2), "utf8");
	});
}

/**
 * 把 turns 序列化成 pi prompt 的一段前缀。
 * - 空 history 返回 ""（caller 直接用 userText，不加空段）
 * - 超过 MAX_HISTORY_CHARS 时，从最早的 turn 开始丢
 *
 * 输出格式：
 *   ## 历史对话
 *   用户: ...
 *   助手: ...
 *
 *   ## 当前消息
 *
 * 末尾留 "## 当前消息\n" 是为了让 caller 直接拼 `${prefix}${userText}`。
 */
export function formatHistory(turns: readonly Turn[]): string {
	if (turns.length === 0) return "";

	// 从最新往最旧累加，超 cap 就停，slice(start) 拿到要保留的子集
	let total = 0;
	let firstKept = 0;
	for (let i = turns.length - 1; i >= 0; i--) {
		// 估算：content 长度 + "用户: " (4) + "\n" (1)
		total += turns[i].content.length + 5;
		if (total > MAX_HISTORY_CHARS) {
			firstKept = i + 1;
			break;
		}
	}
	const kept = turns.slice(firstKept);
	if (kept.length === 0) return "";

	const body = kept
		.map((t) => {
			if (t.role === "summary") return `[对话历史摘要]\n${t.content}`;
			return `${t.role === "user" ? "用户" : "助手"}: ${t.content}`;
		})
		.join("\n");
	return `## 历史对话\n${body}\n\n## 当前消息\n`;
}

/**
 * 触发条件：turns 数 > COMPRESS_THRESHOLD。
 * 行为：把最旧的 COMPRESS_BATCH turns 喂给 caller 提供的 `summarize` 函数，
 *      用返回的字符串生成一条 `role: "summary"` turn，替换那批旧 turns。
 * 失败处理：summarize 返回空 / 抛错 → 不压缩，打 warn；下次 append 再试。
 * 并发：与 append 共用 withLock；LLM 调用在锁内（牺牲一点并发，换来简单一致）。
 * 匹配上层：server.ts 在每次成功 append 一对 turn 后调。
 */
export async function maybeCompress(
	key: string,
	summarize: (turns: readonly Turn[]) => Promise<string>,
	signal: AbortSignal,
): Promise<void> {
	await withLock(key, async () => {
		const data = await loadInternal(key);
		if (data.turns.length <= COMPRESS_THRESHOLD) return;

		const toCompress = data.turns.slice(0, COMPRESS_BATCH);
		const remaining = data.turns.slice(COMPRESS_BATCH);

		if (signal.aborted) return;
		let summary: string;
		try {
			summary = (await summarize(toCompress)).trim();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.warn(`[conversation] summarize failed for key=${key}: ${msg}, skipping compress`);
			return;
		}
		if (signal.aborted) return;
		if (!summary) {
			console.warn(`[conversation] summarize returned empty for key=${key}, skipping compress`);
			return;
		}

		const summaryTurn: Turn = {
			role: "summary",
			content: summary,
			ts: Date.now(),
		};
		data.turns = [summaryTurn, ...remaining];
		data.lastActive = Date.now();

		const file = path.join(dataDir(), `${sanitizeForFilename(key)}.json`);
		await fs.writeFile(file, JSON.stringify(data, null, 2), "utf8");
		console.log(
			`[conversation] compressed key=${key}: ${toCompress.length} turns → 1 summary (${summary.length} chars), remaining=${remaining.length}`,
		);
	});
}
