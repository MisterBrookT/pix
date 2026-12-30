// @area chat @speed commit
// phi 2026-12-29 (session sleep): a sleeping session has no process, but it is not gone. It keeps its name and its mail, and a
// message starts it: the session's host is asked (pix:session:wake), and without an answer pix starts it itself, once however
// many ask (docs/interface.md).
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerChat from "../../plugins/chat/index.ts";
import * as chat from "../../plugins/chat/chat.ts";
import { deliverAlert } from "../../plugins/chat/alert.ts";
import { startAsleep } from "../../plugins/chat/wake.ts";
import { dropClaim } from "../../plugins/shared/start-claim.ts";
import { hub } from "../../plugins/chat/hub.ts";
import registerSession from "../../plugins/session/index.ts";

const text = r => r.content[0].text;
const until = async (what, f) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail(what); };

/** A chat folder, and a stand-in for the host that answers the wake: `refuse` = its words when it will not; `host: false` = none. */
async function setup(t, { refuse, host = true } = {}) {
	const root = process.env.PHI_CHAT_DIR = mkdtempSync(join(tmpdir(), "chat-sleep-")), asked = [], closed = [], started = [], s = { root, asked, closed, started };
	const launch = async (cwd, id) => { started.push([cwd, id]); };
	s.alert = a => deliverAlert({ to: "kaji", from: "health", ...a }, { root, launch });
	const hub = createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }).on("end", () => {
		const end = req.url.endsWith("/action"); if (end) closed.push(JSON.parse(b).action);
		res.writeHead(end ? 202 : 404, { "content-type": "application/json" }).end("{}");
	}); });
	await new Promise(ok => hub.listen(0, "127.0.0.1", ok));
	process.env.PHI_REMOTE_PORT = String(hub.address().port);
	process.env.PHI_REMOTE_TOKEN_PATH = join(root, "token"); writeFileSync(process.env.PHI_REMOTE_TOKEN_PATH, "x");
	t.after(() => { hub.closeAllConnections(); hub.close(); dropClaim("id-kaji"); for (const k of ["PHI_CHAT_DIR", "PHI_REMOTE_PORT", "PHI_REMOTE_TOKEN_PATH"]) delete process.env[k]; });
	s.asleep = (name, session = `id-${name}`) => chat.join_({ name, cwd: `/w/${name}`, pid: process.pid, session, at: 0, status: "idle", doing: "" }, () => {}, root).close("asleep");
	s.inbox = name => existsSync(join(root, name, "inbox")) ? readdirSync(join(root, name, "inbox")).length : 0;
	s.session = name => {
		const handlers = {}, tools = {}, got = [], bus = {}, entries = [];
		const events = { on: (e, f) => (bus[e] ??= []).push(f), emit: (e, x) => { for (const f of bus[e] ?? []) f(x); } };
		if (host) events.on("pix:session:wake", q => { asked.push(q.id); q.answer(refuse ? Promise.reject(new Error(refuse)) : Promise.resolve()); });
		const wake = n => startAsleep(n, root, Date.now(), { pi: { events }, launch });
		const pi = { events, on: (e, f) => (handlers[e] ??= []).push(f), registerTool: x => { tools[x.name] = x; }, registerMessageRenderer() {}, appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
			sendMessage: m => got.push(m), getSessionName: () => name };
		events.on("phi:host:chat", q => { Object.assign(q, { wake, groups: async () => [] }); });
		events.on("phi:host:session", q => { Object.assign(q, { wake, hub: { tokenPath: process.env.PHI_REMOTE_TOKEN_PATH } }); });
		registerChat(pi); registerSession(pi);
		const ctx = { cwd: `/w/${name}`, hasUI: true, sessionManager: { getSessionId: () => `id-${name}`, getEntries: () => entries }, ui: { setStatus() {}, notify() {} } };
		const emit = async (e, x = {}) => { for (const f of handlers[e] ?? []) await f(x, ctx); };
		t.after(() => emit("session_shutdown"));
		return { got, emit, run: async (tool, p) => tools[tool].execute("1", p, undefined, undefined, ctx) };
	};
	return s;
}

test("going to sleep keeps the name and shows on the board; quitting does not", async t => {
	const s = await setup(t), a = s.session("kaji"), me = s.session("desk"); await a.emit("session_start"); await me.emit("session_start");
	process.env.PHI_SLEEPING = "1"; try { await a.emit("session_shutdown", { reason: "quit" }); } finally { delete process.env.PHI_SLEEPING; }
	assert.ok(chat.isAsleep("kaji")); assert.ok(!chat.isLive("kaji"));
	assert.equal(chat.nameFree("kaji", "someone-else"), false); assert.equal(chat.nameFree("kaji", "id-kaji"), true);
	assert.equal(chat.claimName("kaji", 999999, s.root, "someone-else"), "kaji-2");
	assert.equal(chat.claimName("kaji", 999999, s.root, "id-kaji"), "kaji");
	assert.match(text(await me.run("chat", { action: "board" })), /kaji \(id-kaji\) \[asleep\]/);
	await a.emit("session_start"); await a.emit("session_shutdown", { reason: "quit" });
	assert.ok(!chat.isAsleep("kaji")); assert.equal(chat.nameFree("kaji", "someone-else"), true);
});

test("a plain message wakes it through the host, and is read once", async t => {
	const s = await setup(t), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	const woken = s.session("kaji");
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "hello" })), /It was asleep; waking it now/);
	assert.deepEqual([s.asked, s.started], [["id-kaji"], []], "answered: pix starts nothing itself");
	await woken.emit("session_start");
	assert.equal(woken.got.filter(m => m.details?.text === "hello").length, 1); assert.equal(s.inbox("kaji"), 0);
});

test("nobody answers: pix starts it itself in its folder, once for two messages", async t => {
	const s = await setup(t, { host: false }), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	for (const message of ["one", "two"]) assert.match(text(await me.run("chat", { action: "send", to: "kaji", message })), /It was asleep; waking it now/);
	assert.deepEqual(s.started, [["/w/kaji", "id-kaji"]]); assert.equal(s.inbox("kaji"), 2);
});

test("queue:true leaves it asleep; a wake that is refused says why, keeps the mail and is not tried another way", async t => {
	const s = await setup(t, { refuse: "the folder is full" }), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "later", queue: true })), /asleep; it reads this when it wakes/);
	assert.equal(s.asked.length, 0);
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "now" })), /could not be woken now: the folder is full/);
	assert.equal(s.inbox("kaji"), 2); assert.ok(chat.isAsleep("kaji")); assert.deepEqual(s.started, []);
});

test("its chat was deleted: the name is free again", async t => {
	const s = await setup(t); s.asleep("kaji"); // no chat file with this id
	assert.equal(await startAsleep("kaji", s.root, Date.now()), false); assert.equal(chat.nameFree("kaji", "someone-else"), true);
});

test("an alert comes from outside a session: pix starts it itself, and again after it slept again, with no cooldown in the way", async t => {
	const s = await setup(t); s.asleep("kaji");
	assert.equal((await s.alert({ key: "a", text: "red" })).started, true);
	dropClaim("id-kaji"); // it came up, and its end took the claim along
	assert.equal((await s.alert({ key: "b", text: "red" })).started, true);
	assert.deepEqual([s.asked, s.started.length, s.inbox("kaji")], [[], 2, 2]);
});

test("a message that lands while it falls asleep wakes it; one that was read does not", async t => {
	const s = await setup(t); let woke = 0; const wake = () => { woke++; };
	chat.send("desk", "kaji", "hi", s.root); s.asleep("kaji", "id-kaji"); // join_ read it
	chat.wakeIfItFellAsleep("kaji", s.root, wake, 0); await new Promise(r => setTimeout(r, 30)); assert.equal(woke, 0);
	chat.send("desk", "kaji", "too late", s.root);
	chat.wakeIfItFellAsleep("kaji", s.root, wake, 0); await until("woken", () => woke === 1);
});

test("session: a tracked session that sleeps stays open, assign wakes it, end closes it and frees the name", async t => {
	const s = await setup(t), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	assert.match(text(await me.run("session", { action: "assign", name: "kaji", task: "fix it" })), /was asleep and is waking up/);
	assert.deepEqual(s.asked, ["id-kaji"]); assert.equal(s.inbox("kaji"), 1);
	assert.match(text(await me.run("session", { action: "list" })), /kaji .*: asleep/);
	await assert.rejects(me.run("session", { action: "start", name: "kaji", cwd: "/w/desk/x", brief: "b" }), /already named kaji/);
	assert.match(text(await me.run("session", { action: "end", name: "kaji" })), /Ended kaji/);
	assert.deepEqual(s.closed, ["close"]); assert.equal(chat.nameFree("kaji", "someone-else"), true);
});

test("closed on the page while it sleeps: its name is free and a message no longer starts it; one that runs is left alone", async t => {
	const s = await setup(t), page = hub({});
	s.asleep("worker"); s.asleep("other");
	page.sessionClosed("id-worker"); page.sessionClosed("nobody");
	assert.deepEqual([chat.isAsleep("worker", s.root), chat.isAsleep("other", s.root)], [false, true]);
	assert.equal(chat.claimName("worker", process.pid, s.root, "id-new"), "worker");
	const live = chat.join_({ name: "live", cwd: "/w/live", pid: process.pid, session: "id-live", at: 0, status: "idle", doing: "" }, () => {}, s.root);
	page.sessionClosed("id-live");
	assert.equal(chat.isLive("live", s.root), true);
	live.close();
	assert.deepEqual(s.asked, []);
});
