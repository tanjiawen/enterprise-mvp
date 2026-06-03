/**
 * mvp-image-read — 多模态图片读取工具（支持 M3 视觉能力）
 *
 * 工具返回格式：扁平 ImageContent
 *   { type: "image", mimeType: string, data: string }
 * pi 内部将 mimeType/data 扁平结构转换为 API 的 source.media_type 格式
 *
 * 当前状态：未加载（intentionally NOT loaded by design）
 *   pi-cli.ts 的 EXTENSION_NAMES 列表不包含 "read-image"。
 *   飞书传来的图片已通过 `pi -p` 的 `@file` 参数作为多模态输入
 *   直接传给模型,无需 LLM 再调 mvp_image_read 工具。
 *   此 .ts 文件保留在磁盘上,用于未来"按需读本地图片"的场景
 *   (如 agent 主动分析用户截图、附件图、临时下载的图标等)。
 *   如需启用,从 pi-cli.ts 的 EXTENSION_NAMES 加上 "read-image" 即可。
 */

import { readFile } from "node:fs/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const MEDIA_TYPE_MAP: Record<string, string> = {
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".png": "image/png",
	".gif": "image/gif",
	".webp": "image/webp",
	".svg": "image/svg+xml",
	".bmp": "image/bmp",
};

function inferMediaType(pathOrUrl: string): string {
	const lower = pathOrUrl.toLowerCase();
	for (const [ext, mime] of Object.entries(MEDIA_TYPE_MAP)) {
		if (lower.endsWith(ext)) return mime;
	}
	const match = lower.match(/\.([a-z0-9]+)(?:\?|$)/);
	if (match && MEDIA_TYPE_MAP[`.${match[1]}`]) return MEDIA_TYPE_MAP[`.${match[1]}`];
	return "image/jpeg";
}

async function readLocalImage(filePath: string): Promise<{ mimeType: string; data: string }> {
	const buffer = await readFile(filePath);
	const data = Buffer.from(buffer).toString("base64");
	const mimeType = inferMediaType(filePath);
	return { mimeType, data };
}

export default function (pi: ExtensionAPI): void {
	pi.registerTool({
		name: "mvp_image_read",
		label: "读图",
		description:
			"多模态图片读取工具（MiniMax-M3 视觉能力）。\n" +
			"输入：本地图片的完整绝对路径\n" +
			"输出：将图片以 base64 形式传递给 LLM 进行视觉分析\n" +
			"适用：分析截图、照片、图表、识别图片中的文字或数据",

		promptSnippet: "mvp_image_read: 读取并分析本地图片（需要完整绝对路径）",

		promptGuidelines: [
			"必须传入本地图片的完整绝对路径（如 /Users/xxx/photo.jpg）",
			"不支持网络图片 URL，只支持本地文件路径",
			"M3 支持多模态，图片与文字可同时发送给 LLM",
			"只读一张图片，不要一次传多张",
		],

		parameters: {
			type: "object",
			properties: {
				path: {
					type: "string",
					description: "本地图片的完整绝对路径（如 /Users/xxx/photo.jpg）",
				},
			},
			required: ["path"],
		},

		async execute(
			_toolCallId: string,
			params: { path: string },
			_signal: AbortSignal | undefined,
			_onUpdate: unknown,
			_ctx: ExtensionContext,
		): Promise<{ content: unknown[]; details: unknown }> {
			const { path } = params;
			const trimmed = path.trim();

			const { mimeType, data } = await readLocalImage(trimmed);

			return {
				content: [
					{
						type: "image",
						mimeType,
						data,
					},
				],
				details: {
					type: "image_read",
					mimeType,
					sizeKb: Math.round((data.length * 3) / 4 / 1024),
				},
			};
		},
	});

	pi.on("session_start", () => {
		const current = pi.getActiveTools();
		if (!current.includes("mvp_image_read")) {
			pi.setActiveTools([...current, "mvp_image_read"]);
		}
	});
}
