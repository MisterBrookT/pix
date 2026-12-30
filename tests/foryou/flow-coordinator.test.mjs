// @area 4u @speed commit
// brook 2026-12-30: 4u carries no tool in a session; what sessions need is scripts/4u.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import register from "../../plugins/foryou/index.ts";

function fakePi() {
	const handlers = {}, tools = new Map(); let active = ["read", "bash"];
	return {
		handlers, tools, get active() { return active; },
		registerShortcut() {}, registerMarkdownTransformer() {}, registerMessageRenderer() {}, sendMessage() {},
		registerTool: t => { tools.set(t.name, t); active = [...active, t.name]; },
		getActiveTools: () => active, setActiveTools: a => { active = a; }, getAllTools: () => [...tools.values()],
		on: (e, h) => { (handlers[e] ??= []).push(h); },
	};
}
process.env.PHI_CHAT_DIR ??= mkdtempSync(join(tmpdir(), "phi-chat-empty-"));
// Two sessions in one folder share a name; 4u must see which is which (board name + session id).
for (const [n, sid] of [["mango", "A1"], ["mango-3", "C3"]]) { mkdirSync(join(process.env.PHI_CHAT_DIR, n), { recursive: true }); writeFileSync(join(process.env.PHI_CHAT_DIR, n, "me.json"), JSON.stringify({ name: n, cwd: "/w/mango", pid: process.pid, session: sid, doing: n === "mango-3" ? "Kestrel eval" : "", at: 1 })); }
const ctx = id => ({ sessionManager: { getSessionId: () => id } });




// brook 2026-12-21 (dev-loop): every release's upgrade check timed out on "the job tool call": foryou removed `job` from
// the active tools before each turn (a leftover from line sessions), so no session could start a job. Rule: foryou leaves
// the active tools alone. It has no tool of its own since 12-30.
test("foryou registers no tool and leaves the active tools as they are", async () => {
	const pi = fakePi();
	pi.registerTool({ name: "job" });
	register(pi);
	for (const h of pi.handlers.before_agent_start ?? []) await h({}, ctx("S1"));
	assert.deepEqual([...pi.tools.keys()], ["job"]);
	assert.deepEqual(pi.active, ["read", "bash", "job"]);
});
