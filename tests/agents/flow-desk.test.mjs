// @area agents @speed pr
// brook 12-16: "a desk role: one session above all meta sessions, for brook's overall status talks. /session desk makes the
// current session the desk. Exactly one desk; setting a second moves it (the old one goes back to plain pi). Meta sessions
// show under the desk on the board; their parent is the desk."
// Rule (brook 12-21): /session desk sets the role and puts every live meta under it, through the stored leads (chat/sessions.ts). A second desk takes the metas and the first goes back to pi
// at its next input. A session that becomes meta while a desk exists goes under the desk. The board's groups show it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerAgents from "../../plugins/agents/index.ts";
import { claimDesk, deskNow } from "../../plugins/agents/desk.ts";
import { agentsParts } from "../../plugins/agents/parts.ts";
import { boardGroups, boardSessions, setLead } from "../../plugins/chat/sessions.ts";
import { sessionParents } from "../../plugins/session/api.ts";
import agentsConfig from "./fixtures/roles.mjs";

const tools = ["read", "bash", "edit", "write", "chat", "question", "subagent", "session", "check", "vcc_recall"];

/** A chat board and a pix home of its own; `put` = a live session on that board. */
function world() {
	process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-desk-"));
	const root = process.env.PHI_CHAT_DIR = mkdtempSync(join(tmpdir(), "phi-desk-chat-"));
	return (id, x = {}) => { mkdirSync(join(root, id), { recursive: true }); writeFileSync(join(root, id, "me.json"), JSON.stringify({ name: id, session: id, cwd: "/w", pid: process.pid, status: "idle", at: Date.now(), lead: "", ...x })); };
}
const parentOf = id => boardSessions().find(s => s.id === id)?.parent;
const membersOf = id => boardGroups().find(g => g.id === id)?.members.sort();
const until = async (f, what) => { for (const end = Date.now() + 5000; Date.now() < end; await new Promise(r => setTimeout(r, 30))) if (await f()) return; assert.fail(what); };
function session(id, deskTickMs, more = {}) {
	const handlers = new Map(), commands = new Map(), entries = [], notes = [], s = { tools: [...tools] };
	const pi = {
		on: (n, h) => handlers.set(n, h), registerCommand: (n, c) => commands.set(n, c), registerTool: () => {},
		getActiveTools: () => [...s.tools], setActiveTools: t => { s.tools = t.filter(x => tools.includes(x)); },
		setModel: async () => true, setThinkingLevel: () => {}, getSessionName: () => id,
		appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
	};
	registerAgents(pi, async () => agentsConfig, { parts: agentsParts(pi), on: () => false, ...(deskTickMs ? { deskTickMs } : {}), ...more });
	const ctx = { model: undefined, modelRegistry: { getAll: () => [], find: () => undefined }, sessionManager: { getEntries: () => entries, getSessionId: () => id }, ui: { notify: (m, level) => notes.push({ m, level }) } };
	const role = () => entries.filter(e => e.customType === "phi-agent").at(-1)?.data.role ?? "pi";
	return { s, notes, role, start: () => handlers.get("session_start")({}, ctx), input: text => handlers.get("input")({ text }, ctx) };
}

test("/session desk puts the metas under it; a second desk takes them and the first goes back to pi; a new meta goes under the desk", async () => {
	const put = world();
	for (const id of ["tools", "ml", "learn", "travel"]) put(id, { role: "meta" });
	put("kestrel", { lead: "ml" });
	setLead("travel", "learn"); // brook's drag
	put("deskA", { role: "desk" }); put("deskB", { role: "desk" });

	const a = session("deskA");
	await a.start();
	await a.input("/session desk");
	assert.equal(a.role(), "desk");
	assert.deepEqual(a.s.tools, tools, "desk inherits the session's active tools");
	assert.equal(parentOf("kestrel"), "ml", "a meta's own sessions stay under it");
	assert.deepEqual(membersOf("deskA"), ["learn", "ml", "tools", "travel"], "brook 12-21: metas always sit under the desk, a drag included");

	const b = session("deskB");
	await b.start();
	await b.input("/session desk");
	assert.deepEqual(membersOf("deskB"), ["learn", "ml", "tools", "travel"], "a second desk takes the metas");
	assert.deepEqual(await a.input("hello"), { action: "continue" });
	assert.equal(a.role(), "pi", "the first desk goes back to plain pi");
	assert.deepEqual(a.s.tools, tools, "handing off desk preserves the session's tools");
	assert.match(a.notes.at(-1).m, /session deskB is the desk now/);
	assert.equal(b.role(), "desk");

	put("news", { role: "meta" });
	const n = session("news");
	await n.start();
	await n.input("/session meta");
	assert.equal(parentOf("news"), "deskB", "a new meta goes under the desk");
});

// tools 12-17 (bug in the first desk): started from tools' bash (`PHI_AGENT=desk pi`), the desk landed under tools and
// none of the 4 metas moved: the desk was not on the board yet when it took the role, and a desk under a meta makes that
// meta's link a loop. The desk never has a parent, and it keeps placing the metas until they are under it.
test("a desk started from a meta's bash (PHI_AGENT=desk, that meta named as its starter) has no parent and gets all 4 metas", async () => {
	const put = world(), metas = ["tools", "ml", "learn", "life"];
	for (const id of metas) put(id, { role: "meta" });
	const d = session("desk", 50), old = process.env.PHI_AGENT;
	process.env.PHI_AGENT = "desk";
	try { await d.start(); } finally { if (old === undefined) delete process.env.PHI_AGENT; else process.env.PHI_AGENT = old; }
	assert.equal(d.role(), "desk");
	put("desk", { role: "desk", lead: "tools" }); // it joins the board after it took the role
	await until(() => parentOf("desk") === undefined && metas.every(m => parentOf(m) === "desk"), "the metas go under the desk");
	assert.deepEqual(membersOf("desk"), [...metas].sort());
	assert.throws(() => setLead("desk", "ml"), /its own parent/, "a loop is refused");
});

// brook 12-21: "a desk is demoted only by a live session that is still there. If the claimant is gone (no live Pi with that
// id), the previous desk keeps or gets the desk back at its next tick instead of staying plain. And a demotion is loud:
// a 4u item or a chat line to the old desk, not only a ui.notify nobody reads." (16:12 a throwaway PHI_AGENT=desk check
// session claimed the shared kv, exited, and the real desk went plain.)
test("12-21: a claimant that is not live does not demote the desk; the desk takes it back at its next tick, quietly", async () => {
	const put = world();
	put("realDesk");
	const told = [], d = session("realDesk", 40, { claimGraceMs: 0, tell: (to, m) => told.push([to, m]) });
	await d.start(); await d.input("/session desk");
	assert.equal(deskNow(), "realDesk");
	claimDesk("throwaway"); // a test session took the desk and exited: never on the board
	await until(() => deskNow() === "realDesk", "the desk retakes the kv");
	assert.equal(d.role(), "desk", "still the desk");
	assert.deepEqual(await d.input("hi"), { action: "continue" });
	assert.equal(d.role(), "desk");
	assert.deepEqual(told, []);
});

test("12-21: a live claimant still demotes the desk, and the old desk gets a chat line, not only a notify", async () => {
	const put = world();
	put("realDesk"); put("newDesk");
	const told = [], d = session("realDesk", 40, { claimGraceMs: 0, tell: (to, m) => told.push([to, m]) });
	await d.start(); await d.input("/session desk");
	claimDesk("newDesk");
	await until(() => d.role() === "pi", "a live claimant demotes the desk");
	assert.equal(deskNow(), "newDesk");
	assert.equal(told.length, 1); assert.equal(told[0][0], "realDesk"); assert.match(told[0][1], /newDesk is the desk now/);
	assert.equal(d.notes.at(-1).level, "warning");
});

// brook 12-20/12-21 (~/.phi/workers/stability-3.md item 2): "when the desk takes or retakes the desk, it relinks every meta
// whose parent is not the desk (not only those under the remembered old desk). A parent that is not a live session never
// forms a group." And "a session started in a meta's area (cwd under the meta's folder) with no parent should sit under
// that meta." Rules: metas always sit under the desk; a dead parent is repaired (area meta, else none); a parentless plain
// session goes under the meta whose cwd holds its cwd most closely.
test("12-21: a retaking desk relinks metas under any non-desk parent, repairs dead parents, and files area sessions under their meta", async () => {
	const put = world();
	put("realDesk"); put("other");
	put("tools", { role: "meta", cwd: "/w/tools" }); put("ml", { role: "meta", cwd: "/w/ml" });
	put("finbench", { cwd: "/w/ml/finbench" }); // no parent, in ml's area
	put("stray", { cwd: "/elsewhere" });
	put("older", { cwd: "/w/ml/older", lead: undefined }); // an older pix does not say who started it
	put("orphan", { cwd: "/w/tools/x", lead: "ghost" }); // its parent is not a live session
	setLead("tools", "other"); // under some non-desk session
	setLead("ml", "deadClaimant"); // under the dead claimant that took the desk
	const d = session("realDesk", 40, { claimGraceMs: 0, tell: () => {} });
	await d.start(); await d.input("/session desk");
	claimDesk("deadClaimant");
	await until(async () => deskNow() === "realDesk" && (parentOf("tools")) === "realDesk" && (parentOf("ml")) === "realDesk", "metas under any non-desk parent move to the desk");
	await until(async () => (parentOf("finbench")) === "ml", "a parentless session in ml's area goes under ml");
	await until(async () => (parentOf("orphan")) === "tools", "a dead parent is repaired to the area's meta");
	assert.equal(sessionParents().parents.older, undefined, "not known: no lead is stored for it");
	assert.equal(parentOf("stray"), undefined, "outside every area: stays without a parent");
});
