// scripts/4u.mjs next to a session: this test process plays Pi (its fake events drive plugins/foryou), and the command runs as its child
// with that session's id, as from Pi's bash.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import register from "../../plugins/foryou/index.ts";

delete process.env.PI_SUBAGENT_CHILD; delete process.env.PI_SUBAGENT_DEPTH; delete process.env.PI_SESSION_ID; // a test run inside a subagent
export const CLI = new URL("../../scripts/4u.mjs", import.meta.url).pathname;
export const MEMORY = "---\nname: about-me\n---\n# brook\n- PhD student\n- be brief\n";

/** -> {code, out, err}; `env` over this process's own. */
export const run4u = (dir, args, env = {}) => new Promise(done => {
	const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, PHI_PROACTIVE_DIR: dir, ...env } });
	let out = "", err = ""; p.stdout.on("data", d => { out += d; }); p.stderr.on("data", d => { err += d; });
	p.on("close", code => done({ code, out, err }));
});
export function folder() {
	const dir = mkdtempSync(join(tmpdir(), "4u-cmd-"));
	mkdirSync(join(dir, "memory")); writeFileSync(join(dir, "memory", "SKILL.md"), MEMORY);
	return dir;
}
export function fakeSession(dir, id = "s1", { ui = { hasUI: false }, name = "learn" } = {}) {
	const handlers = {}, sent = [];
	register({ on: (e, f) => (handlers[e] ??= []).push(f), events: { on: () => () => {}, emit() {} }, registerTool() {}, registerShortcut() {}, registerCommand() {}, registerMessageRenderer() {},
		getActiveTools: () => [], setActiveTools() {}, getSessionName: () => name, sendMessage: (m, o) => sent.push([m, o]) }, { dir, cardPollMs: 60_000 });
	const ctx = { ui: {}, isIdle: () => true, sessionManager: { getSessionId: () => id, getSessionName: () => name }, ...ui };
	const fire = async (event, e = {}) => { let r; for (const f of handlers[event] ?? []) r = await f(e, ctx) ?? r; return r; };
	const start = async (text, source, trigger = { messageType: "user", prompt: text }) => { await fire("input", { text, source }); await fire("before_agent_start", trigger); };
	return { sent, fire, start, typed: () => start("please", "interactive"), run: (args, env) => run4u(dir, args, { PI_SESSION_ID: id, ...env }),
		result: (e = {}) => fire("tool_result", { toolName: "bash", toolCallId: "c1", input: {}, content: [{ type: "text", text: "out" }], ...e }) };
}
