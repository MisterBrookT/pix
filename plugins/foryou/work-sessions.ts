// What brook is working on, for the 4u prompt: the sessions on the chat board, each with its step in the plan and its last line, read
// from the end of its chat file. A chat file can be over 100 MB, so only its tail is read.
import { open } from "node:fs/promises";
import { activeBoard } from "../chat/chat.ts";
import { sessionFileById } from "../shared/session-file.ts";
import { planFromResult, planPart } from "../todo/plan-state.ts";
import { recentSessions, type WorkSession } from "./proactive.ts";

const TAIL = 512 * 1024;
type Entry = { type?: string; message?: { role?: string; toolName?: string; details?: unknown; content?: unknown } };

async function tailOf(file: string): Promise<string[]> {
	const h = await open(file);
	try {
		const { size } = await h.stat(), from = Math.max(0, size - TAIL), { buffer, bytesRead } = await h.read(Buffer.alloc(size - from), 0, size - from, from);
		const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
		return from ? lines.slice(1) : lines; // the first one is cut
	} finally { await h.close(); }
}
const textOf = (content: unknown) => typeof content === "string" ? content
	: Array.isArray(content) ? content.filter((p: { type?: string }) => p?.type === "text").map((p: { text?: string }) => p.text ?? "").join("\n") : "";

const messageOf = (line: string): Entry["message"] => { try { return (JSON.parse(line) as Entry).message; } catch { return undefined; } };
const stepOf = (m: Entry["message"]) => {
	const plan = m?.role === "toolResult" ? planFromResult(m.toolName ?? "", m.details) : undefined;
	return plan && (planPart(plan)?.now ?? "");
};
const saidBy = (m: Entry["message"]) => m?.role === "assistant" && textOf(m.content).trim() || undefined;

/** The step being worked on and the last thing the agent said; what the tail does not hold is left out. */
async function lastOf(file: string): Promise<{ todo?: string; preview?: string }> {
	let todo: string | undefined, preview: string | undefined;
	for (const line of (await tailOf(file)).reverse()) {
		const m = messageOf(line);
		preview ??= saidBy(m);
		todo ??= stepOf(m);
		if (todo !== undefined && preview !== undefined) break;
	}
	return { ...(todo ? { todo } : {}), ...(preview ? { preview } : {}) };
}

export async function workSessions(sessionsDir?: string): Promise<WorkSession[]> {
	const rows = activeBoard().filter(p => p.session).map(p => ({ id: p.session!, name: p.name, cwd: p.cwd, busy: p.status === "busy", updatedAt: p.at }));
	return Promise.all(recentSessions(rows).map(async s => {
		const file = await sessionFileById(s.id, sessionsDir);
		return { ...s, ...(file ? recentSessions([{ ...s, ...await lastOf(file).catch(() => ({})) }])[0] : {}) };
	}));
}
