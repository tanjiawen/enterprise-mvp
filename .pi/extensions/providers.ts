/**
 * §1 — 模块说明
 *
 * providers extension — 注册 LLM providers（MiniMax-CN / DeepSeek / Kimi）。
 * 这些 provider 可在 pi 中选择使用。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI): void {
	pi.registerProvider("minimax-cn", {
		baseUrl: "https://api.minimaxi.com/anthropic",
		apiKey: "$MINIMAX_CN_API_KEY",
		api: "anthropic-messages",
		models: [
			{
				id: "MiniMax-M3",
				name: "MiniMax-M3",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 0.6, output: 2.4, cacheRead: 0.12, cacheWrite: 0 },
				contextWindow: 1_000_000,
				maxTokens: 131_072,
			},
			{
				id: "MiniMax-M2.7",
				name: "MiniMax-M2.7",
				reasoning: true,
				input: ["text"],
				cost: { input: 0.3, output: 1.2, cacheRead: 0.06, cacheWrite: 0.375 },
				contextWindow: 204_800,
				maxTokens: 131_072,
			},
		],
	});

	pi.registerProvider("deepseek-cn", {
		baseUrl: "https://api.deepseek.com",
		apiKey: "$DEEPSEEK_API_KEY",
		api: "anthropic-messages",
	});

	pi.registerProvider("kimi-cn", {
		baseUrl: "https://api.moonshot.cn/v1",
		apiKey: "$KIMI_API_KEY",
		api: "anthropic-messages",
	});
}
