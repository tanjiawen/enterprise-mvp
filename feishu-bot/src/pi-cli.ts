/**
 * Pi CLI wrapper — spawn `pi -p "<prompt>"` for one-shot invocations.
 *
 * Print mode is PI's "send prompt, print response, exit" mode — no RPC, no
 * event stream, no persistent process. Each Feishu turn = one subprocess,
 * which makes the Feishu layer a pure transport pump with no shared state.
 *
 * Extension loading:
 *   Three .pi/extensions/*.ts are loaded. The `providers` extension is
 *   required (registers the custom `minimax-cn` provider). The other two
 *   (query / fetch) register tools the LLM uses for web search and URL
 *   fetching — they are the bot's actual capabilities, not overhead.
 *   `read-image` is intentionally NOT loaded: images arriving from Feishu
 *   are passed to the model as multimodal input via `@file` args, so the
 *   LLM does not need to invoke a separate "read image" tool. The .ts file
 *   is kept on disk for future use cases (e.g., reading other local images
 *   by explicit path).
 *
 * Cancellation:
 *   Caller passes an AbortSignal (typically the global bot shutdown signal).
 *   On abort, the subprocess is killed and the promise rejects. This avoids
 *   hung children when the bot receives SIGTERM mid-turn.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

config();

const PI_BIN = process.env.PI_BIN ?? "/Volumes/开发/我的开发/X/pi-enterprise/packages/coding-agent/dist/cli.js";

const PI_TIMEOUT_MS = 180_000; // 3 min per turn
const PROVIDER = "minimax-cn";
const MODEL = "MiniMax-M3";

/** All PI extensions the bot depends on. Order matters only for readability. */
const EXTENSION_NAMES = ["providers", "query", "fetch"] as const;

/**
 * Resolve the enterprise-mvp root from this file's location.
 * Path: pi-cli.ts → src/ → feishu-bot/ → enterprise-mvp/
 */
function projectRoot(): string {
	return dirname(dirname(dirname(fileURLToPath(import.meta.url))));
}

/**
 * Run pi -p and resolve with the collected stdout.
 *
 * @param prompt  Text prompt (the LLM instruction).
 * @param images  Local image file paths, passed to PI as `@path` args. PI's
 *                file-processor sniffs the binary content to determine MIME,
 *                so the file extension is irrelevant.
 * @param signal  AbortSignal — propagates bot shutdown to the subprocess.
 *
 * Rejects on non-zero exit, timeout, or abort.
 */
export function runPi(prompt: string, images: readonly string[], signal: AbortSignal): Promise<string> {
	const root = projectRoot();
	const args = [
		PI_BIN,
		"-p",
		prompt,
		"--provider",
		PROVIDER,
		"--model",
		MODEL,
		...EXTENSION_NAMES.flatMap((name) => ["--extension", `${root}/.pi/extensions/${name}.ts`]),
		...images.map((p) => `@${p}`),
	] as const satisfies readonly string[];

	// Forward the API key; PI reads it from process.env at provider init.
	const env: NodeJS.ProcessEnv = {
		...process.env,
		MINIMAX_CN_API_KEY: process.env.MINIMAX_CN_API_KEY ?? "",
	};

	return new Promise<string>((resolve, reject) => {
		if (signal.aborted) {
			reject(new Error("aborted before spawn"));
			return;
		}

		const child: ChildProcess = spawn("node", args, {
			env,
			stdio: ["ignore", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";
		let settled = false;
		const settle = (fn: () => void): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			fn();
		};

		const timer = setTimeout(() => {
			console.warn(`[pi-cli] timeout after ${PI_TIMEOUT_MS}ms, killing pid=${child.pid ?? "?"}`);
			child.kill();
			settle(() => reject(new Error(`pi timeout after ${PI_TIMEOUT_MS}ms`)));
		}, PI_TIMEOUT_MS);

		const onAbort = (): void => {
			console.warn(`[pi-cli] aborted, killing pid=${child.pid ?? "?"}`);
			child.kill();
			settle(() => reject(new Error("aborted")));
		};
		signal.addEventListener("abort", onAbort, { once: true });

		console.log(
			`[pi-cli] spawning pid=${child.pid ?? "?"} args=[pi -p "<${prompt.length} chars>" --provider ${PROVIDER} --model ${MODEL}${images.length > 0 ? ` +${images.length} image(s)` : ""}]`,
		);

		child.stdout?.on("data", (chunk: Buffer) => {
			stdout += chunk.toString("utf8");
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr += chunk.toString("utf8");
		});
		child.on("error", (err) => {
			settle(() => reject(err));
		});
		child.on("close", (code) => {
			if (settled) return;
			console.log(`[pi-cli] exit code=${code} stdout=${stdout.length} chars stderr=${stderr.length} chars`);
			if (code === 0) {
				settle(() => resolve(stdout));
			} else {
				const errMsg = stderr.trim() || `pi exited with code ${code}`;
				settle(() => reject(new Error(errMsg)));
			}
		});
	});
}
