/**
 * result-presenter CLI — 命令行入口，委托给共享 result-formatter 模块
 */
import * as readline from "node:readline";
import {
	renderMarkdown,
	renderHtml,
	renderConsole,
	type CrossResponse,
} from "../../extensions/utils/result-formatter.ts";

async function main() {
	const args = process.argv.slice(2);
	const format = args.find((a) => a.startsWith("--format="))?.split("=")[1] ?? "console";

	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	let raw = "";
	for await (const line of rl) raw += line + "\n";
	rl.close();

	let data: CrossResponse;
	try {
		data = JSON.parse(raw);
	} catch {
		console.error("输入不是有效的 JSON，请检查搜索结果的格式");
		process.exit(1);
	}

	switch (format) {
		case "markdown":
			process.stdout.write(renderMarkdown(data));
			break;
		case "html":
			process.stdout.write(renderHtml(data));
			break;
		case "console":
		default:
			process.stdout.write(renderConsole(data));
			break;
	}
}

main().catch((err) => {
	console.error("Error:", err);
	process.exit(1);
});
