// @area chat @speed commit
// phi 2026-12-29 (session sleep): a sleeping session has no process, but it is not gone. It keeps its name and its mail, and a
// message starts it through phi's hub, which starts it once however many ask.
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerChat from "../../plugins/chat/index.ts";
import * as chat from "../../plugins/chat/chat.ts";
import { deliverAlert, startAsleep } from "../../plugins/chat/alert.ts";
import { hub } from "../../plugins/chat/hub.ts";
import registerSession from "../../plugins/session/index.ts";

const text = r => r.content[0].text;
const until = async (what, f) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail(what); };

/** A chat folder, and a stand-in for the hub: `answers` are its replies to /api/resume in turn, the last one repeats. */
async function setup(t, answers = [202]) {
	const root = process.env.PHI_CHAT_DIR = mkdtempSync(join(tmpdir(), "chat-sleep-")), asked = [], closed = [], s = { root, asked, closed, onWake: undefined };
	const hub = createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }).on("end", () => {
		let status = 200;
		if (req.url === "/api/resume") { asked.push(JSON.parse(b).id); status = answers.length > 1 ? answers.shift() : answers[0]; if (status === 202) s.onWake?.(); }
		else if (req.url.endsWith("/action")) { closed.push(JSON.parse(b).action); status = 202; } else status = 404;
		res.writeHead(status, { "content-type": "application/json" }).end("{}");
	}); });
	await new Promise(ok => hub.listen(0, "127.0.0.1", ok));
	process.env.PHI_REMOTE_PORT = String(hub.address().port);
	process.env.PHI_REMOTE_TOKEN_PATH = join(root, "token"); writeFileSync(process.env.PHI_REMOTE_TOKEN_PATH, "x");
	t.after(() => { hub.closeAllConnections(); hub.close(); for (const k of ["PHI_CHAT_DIR", "PHI_REMOTE_PORT", "PHI_REMOTE_TOKEN_PATH"]) delete process.env[k]; });
	s.asleep = (name, session = `id-${name}`) => chat.join_({ name, cwd: `/w/${name}`, pid: process.pid, session, at: 0, status: "idle", doing: "" }, () => {}, root).close("asleep");
	s.inbox = name => existsSync(join(root, name, "inbox")) ? readdirSync(join(root, name, "inbox")).length : 0;
	s.session = name => {
		const handlers = {}, tools = {}, got = [], bus = {}, entries = [];
		const events = { on: (e, f) => (bus[e] ??= []).push(f), emit: (e, x) => { for (const f of bus[e] ?? []) f(x); } };
		const wake = n => startAsleep(n, root, Date.now(), async () => assert.fail("a sleeping session is started by the hub only"));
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

test("a plain message wakes it through the hub, waits for the old process, and is read once", async t => {
	const s = await setup(t, [409, 202]), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	const woken = s.session("kaji");
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "hello" })), /It was asleep; waking it now/);
	assert.deepEqual(s.asked, ["id-kaji", "id-kaji"], "409 = asked again, 202 = done");
	await woken.emit("session_start");
	assert.equal(woken.got.filter(m => m.details?.text === "hello").length, 1); assert.equal(s.inbox("kaji"), 0);
});

test("queue:true leaves it asleep; a wake that fails says so and keeps the mail", async t => {
	const s = await setup(t, [500]), me = s.session("desk"); await me.emit("session_start"); s.asleep("kaji");
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "later", queue: true })), /asleep; it reads this when it wakes/);
	assert.equal(s.asked.length, 0);
	assert.match(text(await me.run("chat", { action: "send", to: "kaji", message: "now" })), /could not be woken now/);
	assert.equal(s.inbox("kaji"), 2); assert.ok(chat.isAsleep("kaji"));
});

test("its chat was deleted: the name is free again", async t => {
	const s = await setup(t, [400]); s.asleep("kaji");
	assert.equal(await startAsleep("kaji", s.root, Date.now()), false); assert.equal(chat.nameFree("kaji", "someone-else"), true);
});

test("an alert wakes it each time, with no cooldown in the way", async t => {
	const s = await setup(t); s.asleep("kaji");
	for (const key of ["a", "b"]) assert.equal((await deliverAlert({ to: "kaji", from: "health", key, text: "red" }, { root: s.root })).started, true);
	assert.equal(s.asked.length, 2); assert.equal(s.inbox("kaji"), 2);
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
