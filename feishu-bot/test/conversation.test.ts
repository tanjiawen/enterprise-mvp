/**
 * §1 — 测试说明
 *
 * 覆盖 conversation.ts 的**纯逻辑**部分（无 IO / 无副作用 / 无异步）。
 *
 * 不测的部分：
 *   - `load` / `append` / `maybeCompress` — 都涉及文件 IO + 全局锁
 *   - `dataDir` — 依赖 import.meta.url 解析路径，行为与运行环境耦合
 *
 * 这两个留给手测 + spc 配对检查兜底（agent.md §4: 完整规范的相互嵌套）。
 */

import { describe, expect, it } from "vitest";
import { formatHistory, makeKey, sanitizeForFilename, type Turn } from "../src/conversation.js";

// ── §2 — makeKey ───────────────────────────────────────────────────────────

describe("makeKey", () => {
	it("拼出 ${chatType}:${chatId}:${senderId}", () => {
		expect(makeKey("dm", "oc_abc", "ou_xyz")).toBe("dm:oc_abc:ou_xyz");
		expect(makeKey("group", "oc_grp", "ou_xyz")).toBe("group:oc_grp:ou_xyz");
	});
});

// ── §3 — sanitizeForFilename ───────────────────────────────────────────────

describe("sanitizeForFilename", () => {
	it("替换非安全字符为 _", () => {
		expect(sanitizeForFilename("dm:oc_abc:ou_xyz")).toBe("dm_oc_abc_ou_xyz");
	});
	it("保留 [a-zA-Z0-9_.-]", () => {
		expect(sanitizeForFilename("a.b-c_d.e")).toBe("a.b-c_d.e");
	});
	it("空串保持空串", () => {
		expect(sanitizeForFilename("")).toBe("");
	});
	it("中文 / 特殊符号全替换", () => {
		expect(sanitizeForFilename("中文/key value")).toBe("___key_value");
	});
});

// ── §4 — formatHistory ─────────────────────────────────────────────────────

const mkTurn = (role: Turn["role"], content: string): Turn => ({ role, content, ts: 0 });

describe("formatHistory", () => {
	it("空 history 返回空串", () => {
		expect(formatHistory([])).toBe("");
	});

	it("单条 user turn", () => {
		const out = formatHistory([mkTurn("user", "hi")]);
		expect(out).toBe("## 历史对话\n用户: hi\n\n## 当前消息\n");
	});

	it("user + assistant 交替", () => {
		const out = formatHistory([mkTurn("user", "你好"), mkTurn("assistant", "你好呀")]);
		expect(out).toBe("## 历史对话\n用户: 你好\n助手: 你好呀\n\n## 当前消息\n");
	});

	it("summary turn 渲染为 [对话历史摘要] 块", () => {
		const out = formatHistory([
			mkTurn("summary", "用户叫小刘"),
			mkTurn("user", "我叫什么?"),
		]);
		expect(out).toBe("## 历史对话\n[对话历史摘要]\n用户叫小刘\n用户: 我叫什么?\n\n## 当前消息\n");
	});

	it("超长 history 截断（丢弃最早的）", () => {
		// 100 条，每条 1000 字符 → 估算 100500，远超 80K
		const turns: Turn[] = Array.from({ length: 100 }, (_, i) => mkTurn("user", "x".repeat(1000) + i));
		const out = formatHistory(turns);
		// 必有 ## 当前消息 头
		expect(out.startsWith("## 历史对话\n")).toBe(true);
		expect(out.endsWith("\n\n## 当前消息\n")).toBe(true);
		// 截断后保留的 turns 数远少于 100
		const keptLines = out.split("\n").filter((l) => l.startsWith("用户: ") || l.startsWith("助手: "));
		expect(keptLines.length).toBeLessThan(100);
		expect(keptLines.length).toBeGreaterThan(0);
		// 最旧的若干 turn（包含索引 0..9 这样的低 i）应被丢
		const allKeptContent = keptLines.join("\n");
		expect(allKeptContent).not.toContain("x".repeat(1000) + "0");
		expect(allKeptContent).toContain("x".repeat(1000) + "99"); // 最新的那条必须保留
	});
});
