/**
 * Feishu bot — print mode (one-shot per turn).
 *
 * Architecture:
 *   Feishu WS ─im.message.receive_v1─> dispatcher ─> parseEvent()
 *                                                      │
 *                                          ┌───────────┴───────────┐
 *                                          ▼                       ▼
 *                                       text                    image
 *                                          │                       │
 *                                          │              downloadImage() to /tmp
 *                                          │                       │
 *                                          └───────────┬───────────┘
 *                                                      ▼
 *                                       1) sendMsg("已收到,正在处理...")   ← 立即 ack
 *                                       2) conversation.load(key)
 *                                       3) formatHistory(turns) + userText
 *                                       4) handle(chatId, prompt, images)
 *                                              │
 *                                              spawn "pi -p <history+msg> @img"
 *                                              │
 *                                              collect stdout ─> sendMsg(chatId, reply)
 *                                              │
 *                                              cleanup temp image(s)
 *                                       5) conversation.append(key, user)
 *                                          conversation.append(key, assistant)
 *                                          (仅 reply ≠ null 时执行)
 *
 * Why this is simpler than RPC mode:
 *   - No persistent PI process, no JSONL protocol, no event stream
 *   - Each turn = one spawn, one response, one send
 *   - Failures surface immediately via exit code and stderr
 *   - No session mapping, no markdown post-processing
 *
 * Context (conversation):
 *   Per-user-per-group key (`<chatType>:<chatId>:<senderId>`) → JSON file.
 *   24h idle 或 30 turns 触发截断；图片消息以 `[图片]` / `[图片: caption]` 占位
 *   入历史，bytes 不入。读 / 写由 ./conversation.ts 负责。
 *
 * Concurrency:
 *   Each pi -p is an independent subprocess, so we COULD run turns in parallel.
 *   We still serialize them on a run chain to keep the log readable and stay
 *   within API rate limits. Flip the chain to a no-op if parallel is needed.
 *
 * Shutdown:
 *   Every async call (runPi, sendMsg, handle) receives the global AbortSignal
 *   so SIGTERM/SIGINT cleanly cancels in-flight work — no hung subprocesses.
 *
 * Multimodal:
 *   M3 (the active model) supports `input: ["text", "image"]`. Image messages
 *   from Feishu are downloaded to /tmp/feishu-bot/{uuid}.img, then passed to
 *   PI as @file args. PI's file-processor sniffs the binary content to
 *   determine the MIME type, so the extension is irrelevant.
 */

import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import * as lark from "@larksuiteoapi/node-sdk";
import { append, formatHistory, load, makeKey, maybeCompress, type Turn } from "./conversation.js";
import { runPi } from "./pi-cli.js";

// ── §2 — Constants ─────────────────────────────────────────────────────────

/** PID file path — 对齐 proxy 风格，start.sh 读这个文件二次强杀。 */
const PID_FILE = "/tmp/enterprise-mvp-feishu.pid";

// ── §3 — Types ─────────────────────────────────────────────────────────────

/** Subset of Feishu's `im.message.receive_v1` event payload that we read. All fields optional — see parseEvent for the type guard. */
interface FeishuImMessageV1 {
	sender?: {
		sender_id?: { open_id?: string; user_id?: string; union_id?: string };
		sender_type?: string;
	};
	message?: {
		message_id?: string;
		chat_id?: string;
		chat_type?: "p2p" | "group" | string;
		message_type?: string;
		content?: string; // JSON-stringified per Feishu protocol
	};
}

/** Discriminated union of events the bot can act on. Produced by `parseEvent`. */
type ParsedFeishuEvent =
	| {
			/** 文本消息。 */
			kind: "text";
			chatId: string;
			chatType: "dm" | "group";
			senderId: string;
			text: string;
	  }
	| {
			/** 图片消息（caption 可空）。 */
			kind: "image";
			chatId: string;
			chatType: "dm" | "group";
			senderId: string;
			messageId: string;
			imageKey: string;
			caption: string;
	  };

/**
 * Default prompt when the user sends an image without any text.
 *
 * Empty: the image is already passed to the model as multimodal input via
 * `@file` in pi-cli.ts (PI's file-processor sniffs MIME and converts the
 * bytes to a vision-compatible input). No additional instruction is needed,
 * and explicitly prompting the model to "analyze" used to nudge it to invoke
 * the now-removed `mvp_image_read` tool redundantly.
 */
const IMAGE_DEFAULT_PROMPT = "";

/** Pull the message_type out of an event payload, or undefined if malformed. */
function getMessageType(data: unknown): string | undefined {
	if (data === null || typeof data !== "object") return undefined;
	const msg = (data as FeishuImMessageV1).message;
	return msg?.message_type;
}

/**
 * Type guard: extract a valid text or image message from the dispatcher payload.
 * Returns null for unsupported types, malformed JSON, or empty text.
 */
function parseEvent(data: unknown): ParsedFeishuEvent | null {
	if (data === null || typeof data !== "object") return null;
	const msg = (data as FeishuImMessageV1).message;
	if (!msg?.message_type || !msg.chat_id || !msg.content) return null;
	const chatId = msg.chat_id;
	const chatType: "dm" | "group" = msg.chat_type === "group" ? "group" : "dm";
	const senderId =
		(data as FeishuImMessageV1).sender?.sender_id?.open_id ??
		(data as FeishuImMessageV1).sender?.sender_id?.user_id ??
		(data as FeishuImMessageV1).sender?.sender_id?.union_id ??
		"unknown";

	if (msg.message_type === "text") {
		try {
			const parsed = JSON.parse(msg.content) as { text?: string };
			const text = (parsed.text ?? "").trim();
			if (text) return { kind: "text", chatId, chatType, senderId, text };
		} catch {
			/* fall through */
		}
		return null;
	}

	if (msg.message_type === "image" && msg.message_id) {
		try {
			const parsed = JSON.parse(msg.content) as { image_key?: string; text?: string };
			if (parsed.image_key) {
				return {
					kind: "image",
					chatId,
					chatType,
					senderId,
					messageId: msg.message_id,
					imageKey: parsed.image_key,
					caption: (parsed.text ?? "").trim(),
				};
			}
		} catch {
			/* fall through */
		}
		return null;
	}

	return null;
}

// ── §4 — Global exception handlers ─────────────────────────────────────────

process.on("uncaughtException", (err) => {
	console.error("[fatal] uncaughtException:", err.message, err.stack?.slice(0, 300));
	process.exit(1);
});
process.on("unhandledRejection", (err) => {
	console.error("[fatal] unhandledRejection:", String(err));
	process.exit(1);
});

// ── §5 — Config ────────────────────────────────────────────────────────────

const APP_ID = process.env.FEISHU_APP_ID ?? "";
const APP_SECRET = process.env.FEISHU_APP_SECRET ?? "";
const TEMP_IMAGE_DIR = "/tmp/feishu-bot";

if (!APP_ID || !APP_SECRET) {
	console.error("[fatal] FEISHU_APP_ID or FEISHU_APP_SECRET not set");
	process.exit(1);
}

const feishu = new lark.Client({ appId: APP_ID, appSecret: APP_SECRET });

// ── §6 — Helpers (parseEvent / send / download / cleanup / summarizer) ────

/** Send a text message to a Feishu chat. Honors abort signal (checked pre-call). */
async function sendMsg(chatId: string, text: string, signal: AbortSignal): Promise<void> {
	if (signal.aborted) {
		console.warn(`[feishu] [send] chatId=${chatId} aborted before call`);
		return;
	}
	console.log(
		`[feishu] [send] chatId=${chatId} len=${text.length} preview="${text.slice(0, 60)}${text.length > 60 ? "..." : ""}"`,
	);
	await feishu.im.message.create({
		params: { receive_id_type: "chat_id" },
		data: {
			receive_id: chatId,
			msg_type: "text",
			content: JSON.stringify({ text }),
		},
	});
}

/**
 * Download a Feishu image resource to a temp file. The file extension is
 * `.img` because PI's file-processor sniffs the binary content to determine
 * the actual MIME type — the extension is just a label on disk.
 */
async function downloadImage(messageId: string, imageKey: string, signal: AbortSignal): Promise<string> {
	if (signal.aborted) throw new Error("aborted before download");

	await mkdir(TEMP_IMAGE_DIR, { recursive: true });
	const tempPath = `${TEMP_IMAGE_DIR}/${randomUUID()}.img`;

	// `params.type` is required by the SDK and tells Feishu which decoder to
	// use (image / file / audio / video). We're downloading an image.
	const res = await feishu.im.messageResource.get({
		params: { type: "image" },
		path: { message_id: messageId, file_key: imageKey },
	});
	if (signal.aborted) {
		throw new Error("aborted during download");
	}

	await res.writeFile(tempPath);
	if (signal.aborted) {
		await unlink(tempPath).catch(() => undefined);
		throw new Error("aborted after download");
	}
	return tempPath;
}

/** Best-effort cleanup of temp image files; ignores individual failures. */
async function cleanupImages(paths: readonly string[]): Promise<void> {
	for (const p of paths) {
		await unlink(p).catch(() => undefined);
	}
}

/**
 * 构造 summarize 闭包给 maybeCompress 用。
 * - prompt 用中文，要求保留关键事实/偏好/未完成任务，≤200 字
 * - 复用 runPi（多模态/工具都不需要，但走同一个 pi 进程最省事）
 * - 整段调用的错误由 maybeCompress 内部 catch（返回空时它会跳过压缩）
 */
function buildSummarizer(signal: AbortSignal): (turns: readonly Turn[]) => Promise<string> {
	return async (turns) => {
		const dialogue = turns
			.map((t) => {
				if (t.role === "summary") return `[摘要] ${t.content}`;
				return `${t.role === "user" ? "用户" : "助手"}: ${t.content}`;
			})
			.join("\n");
		const prompt =
			`请将以下对话历史压缩为简洁的中文摘要，保留关键事实（名字/数字/决定）、` +
			`用户偏好、未完成任务和上下文关系。不超过 200 字。\n\n${dialogue}\n\n摘要：`;
		return (await runPi(prompt, [], signal)).trim();
	};
}

// ── §7 — Handler ───────────────────────────────────────────────────────────

/**
 * Process a single Feishu turn end-to-end: invoke pi with the user's prompt
 * (and any images), then send the result back. Cleans up temp image files in
 * a finally block regardless of outcome. Honors the abort signal at every
 * step so SIGTERM cancels in-flight work without leaking subprocesses.
 *
 * Returns the reply text on success, or `null` if the turn produced no
 * reply (empty / error / aborted). Caller is responsible for storing the
 * pair in conversation history — this function does not write context.
 */
async function handle(
	chatId: string,
	userText: string,
	imagePaths: readonly string[],
	signal: AbortSignal,
): Promise<string | null> {
	if (signal.aborted) return null;
	console.log(`[feishu] [handle] chatId=${chatId} text="${userText}" images=${imagePaths.length}`);
	try {
		const reply = (await runPi(userText, imagePaths, signal)).trim();
		if (signal.aborted) {
			console.warn(`[feishu] [handle] chatId=${chatId} aborted before send`);
			return null;
		}
		if (!reply) {
			console.warn(`[feishu] [handle] chatId=${chatId} empty reply, sending fallback`);
			await sendMsg(chatId, "（助手未返回内容）", signal);
			return null;
		}
		await sendMsg(chatId, reply, signal);
		return reply;
	} catch (err) {
		if (signal.aborted) return null;
		const message = err instanceof Error ? err.message : String(err);
		console.error(`[feishu] [handle-error] chatId=${chatId}: ${message}`);
		await sendMsg(chatId, `Agent 处理失败: ${message}`, signal);
		return null;
	} finally {
		await cleanupImages(imagePaths);
	}
}

// ── §8 — Main ──────────────────────────────────────────────────────────────

async function main(): Promise<void> {
	console.log("[boot] Feishu bot starting (print mode)...");
	console.log("[boot] appId:", APP_ID);

	// Global controller — propagated through every async operation so SIGTERM
	// cleanly cancels in-flight work (pi subprocess + Feishu send).
	const controller = new AbortController();
	process.on("SIGTERM", () => {
		console.log("[shutdown] SIGTERM, aborting...");
		controller.abort();
	});
	process.on("SIGINT", () => {
		console.log("[shutdown] SIGINT, aborting...");
		controller.abort();
	});

	// Serial queue — protects against log interleaving and API rate limits.
	let runChain: Promise<void> = Promise.resolve();

	const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.warn });
	dispatcher.register({
		"im.message.receive_v1": async (data: unknown) => {
			if (controller.signal.aborted) return;
			const event = parseEvent(data);
			if (!event) {
				const messageType = getMessageType(data);
				if (messageType && messageType !== "text" && messageType !== "image") {
					console.log(`[feishu] [recv] ignoring unsupported type=${messageType}`);
				} else {
					console.log(`[feishu] [recv] malformed or empty event`);
				}
				return;
			}

			const key = makeKey(event.chatType, event.chatId, event.senderId);

			if (event.kind === "text") {
				console.log(`[feishu] [recv] chatId=${event.chatId} text="${event.text}"`);
				runChain = runChain
					.then(async () => {
						// 1) 立即 ack — 用户感知"已收到"
						await sendMsg(event.chatId, "已收到,正在处理...", controller.signal);
						// 2) 加载历史 → 拼到 prompt 前
						const ctx = await load(key);
						const prefix = formatHistory(ctx.turns);
						// 3) 调 pi
						const reply = await handle(event.chatId, prefix + event.text, [], controller.signal);
						// 4) 成功才入历史；失败不入（避免污染）
						if (reply !== null) {
							await append(key, "user", event.text);
							await append(key, "assistant", reply);
							// 5) 入完检查是否需要压缩旧 turns
							await maybeCompress(key, buildSummarizer(controller.signal), controller.signal);
						}
					})
					.catch(async (err) => {
						if (controller.signal.aborted) return;
						const message = err instanceof Error ? err.message : String(err);
						console.error(`[feishu] [text-error] chatId=${event.chatId}: ${message}`);
						await sendMsg(event.chatId, `处理失败: ${message}`, controller.signal);
					});
				return;
			}

			// event.kind === "image"
			console.log(`[feishu] [recv] chatId=${event.chatId} image_key=${event.imageKey}`);
			runChain = runChain
				.then(async () => {
					const path = await downloadImage(event.messageId, event.imageKey, controller.signal);
					console.log(`[feishu] [image] chatId=${event.chatId} downloaded to ${path}`);
					// 1) ack
					await sendMsg(event.chatId, "已收到图片,正在处理...", controller.signal);
					// 2) 历史占位符：有 caption 用 "[图片: caption]"，否则 "[图片]"
					const userTurn = event.caption ? `[图片: ${event.caption}]` : "[图片]";
					// 3) 加载历史 + 拼 prompt
					const ctx = await load(key);
					const prefix = formatHistory(ctx.turns);
					// 4) 调 pi（多模态：图片走 @file 路径，prompt 仍用 IMAGE_DEFAULT_PROMPT）
					const reply = await handle(event.chatId, prefix + IMAGE_DEFAULT_PROMPT, [path], controller.signal);
					// 5) 入历史
					if (reply !== null) {
						await append(key, "user", userTurn);
						await append(key, "assistant", reply);
						// 6) 压缩
						await maybeCompress(key, buildSummarizer(controller.signal), controller.signal);
					}
				})
				.catch(async (err) => {
					if (controller.signal.aborted) return;
					const message = err instanceof Error ? err.message : String(err);
					console.error(`[feishu] [image-error] chatId=${event.chatId}: ${message}`);
					await sendMsg(event.chatId, `图片处理失败: ${message}`, controller.signal);
				});
		},
	});

	const ws = new lark.WSClient({
		appId: APP_ID,
		appSecret: APP_SECRET,
		loggerLevel: lark.LoggerLevel.warn,
	});
	await ws.start({ eventDispatcher: dispatcher });
	// 写 PID 文件，供下次 start.sh 启动时通过 /tmp/enterprise-mvp-feishu.pid
	// 找到并强杀本进程。对齐 proxy 现有做法。
	await writeFile(PID_FILE, String(process.pid), "utf8");
	console.log(`[boot] Feishu WS connected (pid=${process.pid}), waiting for messages...`);
}

main().catch((err) => {
	console.error("[fatal] startup failed:", err);
	process.exit(1);
});
