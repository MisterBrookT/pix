// @area tools @speed commit
// brook 12-17: "`session` tool. Actions: start (name, cwd, role: plain | meta | desk, brief) and list. Start runs a real
// Pi session the way tools did by hand (tmux, PHI_AGENT=<role>, pi --name <name>, the brief as the first prompt); the
// board name is the given name. Parent: the starter; desk has none; a meta goes under the desk. A duplicate name is
// refused." And: "sessions started with `session start`, each open until that session reports done (its next message
// starting with "done:") or stops. Each check lists every open one." Also: "`job` ... next to Pi's native bash (never
// override or wrap `bash`)"; setting the next check moves to the check clock itself.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
process.env.PI_CODING_AGENT_DIR ??= await mkdtemp(join(tmpdir(), "phi-session-agent-"));
import { createEventBus, SessionManager } from "@earendil-works/pi-coding-agent";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { registerServices } from "../../plugins/remote/session/services.ts";
import { tmuxServer } from "../../plugins/shared/tmux-server.ts";
import registerJob from "../../plugins/job/index.ts";
import registerSession from "../../plugins/session/index.ts";
import { backgroundState } from "../../plugins/shared/background-state.ts";

// Phi's hub, as far as a start needs it (phi plugins/remote/hub/launch-route.ts): what it was asked, and the next answers.
const asked = [], answers = [];
const hub = createServer((req, res) => {
	let raw = ""; req.on("data", d => { raw += d; });
	req.on("end", () => {
		asked.push({ key: req.headers.authorization, ...JSON.parse(raw) });
		const a = answers.shift() ?? [202, { started: true }];
		if (a === "lost") return req.socket.destroy();
		res.writeHead(a[0], { "content-type": "application/json" }).end(JSON.stringify(a[1]));
	});
});
await new Promise(ok => hub.listen(0, "127.0.0.1", ok)); hub.unref();
process.env.PHI_REMOTE_PORT = String(hub.address().port);
process.env.PHI_REMOTE_TOKEN_PATH = join(await mkdtemp(join(tmpdir(), "phi-session-hub-")), "token");
await writeFile(process.env.PHI_REMOTE_TOKEN_PATH, "key-1\n");

const text = (r) => r.content.map((p) => p.text ?? "").join("\n");
function fakeTimers() {
	const pending = new Map(); let n = 0;
	return {
		setTimeout(cb, delay) { const id = ++n; pending.set(id, { cb, delay }); return id; },
		clearTimeout(id) { pending.delete(id); },
		get delays() { return [...pending.values()].map((x) => x.delay); },
		fire() { const [id, x] = pending.entries().next().value; pending.delete(id); x.cb(); },
	};
}

async function harness({ desk, live = [] } = {}) {
	const tools = new Map(), handlers = new Map(), messages = [], entries = [];
	asked.length = 0; answers.length = 0;
	const timers = fakeTimers(); let now = 0;
	const sm = SessionManager.inMemory();
	const pi = {
		events: createEventBus(),
		registerTool: (t) => tools.set(t.name, t), registerMessageRenderer() {}, registerCommand() {},
		on: (n, h) => handlers.set(n, [...(handlers.get(n) ?? []), h]),
		sendMessage: (m, o) => messages.push({ m, o }),
		appendEntry: (customType, data) => { entries.push({ customType, data }); sm.appendCustomEntry(customType, data); },
	};
	const board = [...live], reads = { board: 0 };
	registerServices(pi, [process.cwd()]);
	registerJob(pi, timers, () => now);
	registerSession(pi, { board: () => { reads.board++; return board; }, desk: () => desk, now: () => now });
	const ctx = { cwd: "/tmp", mode: "tui", hasUI: false, sessionManager: sm, ui: { notify() {}, setStatus() {} } };
	for (const h of handlers.get("session_start")) await h({}, ctx);
	const call = (name, args) => { const t = tools.get(name); return t.execute("t", validateToolArguments(t, { type: "toolCall", id: "t", name, arguments: args }), undefined, undefined, ctx); };
	const emit = (ev, e) => Promise.all((handlers.get(ev) ?? []).map((h) => h(e, ctx)));
	return { pi, reads, tools, call, emit, asked, board, timers, messages, entries, sm, me: sm.getSessionId(), setNow: (t) => { now = t; } };
}

test("Pi's bash stays Pi's own: job and session register no bash tool; job is start/output/stop", async () => {
	const h = await harness();
	assert.ok(!h.tools.has("bash") && !h.tools.has("background"));
	assert.deepEqual([...h.tools.keys()].sort(), ["check", "job", "session"]);
	assert.deepEqual(h.tools.get("job").parameters.properties.action.enum, ["start", "output", "stop"]);
});

for (const [role, parent] of [["plain", "starter"], ["meta", "desk-id"], ["desk", ""]]) {
	test(`session start (${role}): Phi's hub gets the name, the brief, the role and the right parent`, async () => {
		const h = await harness({ desk: "desk-id" });
		const r = await h.call("session", { action: "start", name: "news-infra", cwd: "/tmp", role, brief: "do the thing" });
		assert.match(text(r), /Started news-infra/);
		assert.ok(text(r).includes(`tmux ${tmuxServer().join(" ")} attach -t =news-infra`), "the attach hint names the hub's socket");
		const [{ id, ...sent }] = h.asked;
		assert.match(id, /^[0-9a-f-]{36}$/); assert.equal(r.details.id, id);
		assert.deepEqual(sent, { path: "/tmp", key: "Bearer key-1", name: "news-infra", tmuxName: "news-infra", prompt: "do the thing", parent: parent === "starter" ? h.me : parent, role });
		h.board.push({ name: "news-infra" });
		assert.match(text(await h.call("session", { action: "list" })), /news-infra \(.*\): live/);
	});
}

test("a live name is refused", async () => {
	const h = await harness({ live: [{ name: "taken" }] });
	await assert.rejects(h.call("session", { action: "start", name: "taken", cwd: "/tmp", brief: "x" }), /already named taken/);
	assert.equal(h.asked.length, 0);
});

test("a started session joins the check clock and leaves it on its done: message; check sets the next check", async () => {
	const h = await harness();
	await h.call("session", { action: "start", name: "w1", cwd: "/tmp", brief: "x" });
	h.board.push({ name: "w1" });
	const firstCheck = 30 * 60_000;
	assert.deepEqual(h.timers.delays, [firstCheck]);
	h.setNow(firstCheck); h.timers.fire();
	const check = h.messages.at(-1).m.content;
	assert.match(check, /Session w1 \(plain, \/tmp\)/);
	assert.match(check, /Check each one as its lead would/);
	await h.call("check", { minutes: 7 });
	assert.deepEqual(h.timers.delays, [7 * 60_000]);
	await h.emit("message_end", { message: { role: "custom", customType: "phi-chat", details: { from: "w1", text: "fyi: halfway" } } });
	assert.deepEqual(h.timers.delays, [7 * 60_000], "not done yet");
	await h.emit("message_end", { message: { role: "custom", customType: "phi-chat", details: { from: "w1", text: "done: shipped" } } });
	h.setNow(40 * 60_000);
	await h.call("job", { action: "output" });
	assert.match(text(await h.call("session", { action: "list" })), /w1 .*: done/);
	await assert.rejects(h.call("check", { minutes: 5 }), /Nothing open/);
});

test("a started session that leaves the board stops being open", async () => {
	const h = await harness();
	await h.call("session", { action: "start", name: "w2", cwd: "/tmp", brief: "x" });
	h.board.push({ name: "w2" });
	assert.match(text(await h.call("session", { action: "list" })), /live/);
	h.board.pop();
	assert.match(text(await h.call("session", { action: "list" })), /stopped/);
	await assert.rejects(h.call("check", { minutes: 5 }), /Nothing open/);
});

// 2026-12-25: the footer and the tab title ask for the background state at every repaint and once a second. Each question read every
// session file on the chat board (1356), in every Pi, also with nothing tracked.
test("asking for the background state never reads the board; a tracked session that left is still closed at the due check", async () => {
	const h = await harness(), ask = () => { for (let i = 0; i < 100; i++) backgroundState(h.pi); };
	assert.equal(h.reads.board, 0, "nothing tracked: not read at the start either");
	ask();
	assert.equal(h.reads.board, 0, "nothing tracked");
	await h.call("session", { action: "start", name: "w3", cwd: "/tmp", brief: "x" });
	h.board.push({ name: "w3" });
	await h.call("session", { action: "list" });
	const before = h.reads.board;
	ask();
	assert.equal(h.reads.board, before, "one tracked");
	h.board.pop(); h.setNow(30 * 60_000);
	const sent = h.messages.length;
	h.timers.fire();
	assert.equal(h.messages.length, sent, "no check about a session that is gone");
	await assert.rejects(h.call("check", { minutes: 5 }), /Nothing open/);
});

// brook 12-17 (folder rule): "a sub-session's folder sits inside its lead's folder"; `session start` refuses a cwd
// outside the parent's, with agent-config (lead tools) and kestrel (lead ml) as the named exceptions, and the error says which
// folder would fit.
test("folder rule: a session's cwd sits inside its lead's; agent-config and kestrel are the only exceptions", async () => {
	const { folderProblem } = await import("../../plugins/session/index.ts");
	const home = "/Users/b";
	const tools = { name: "tools", cwd: "/Users/b/workspace/tools" }, ml = { name: "ml", cwd: "/Users/b/workspace/mlkit" };
	assert.equal(folderProblem("/Users/b/workspace/tools/phi", tools, "phi", home), undefined);
	assert.equal(folderProblem("/Users/b/workspace/tools", tools, "x", home), undefined, "the same folder counts");
	assert.equal(folderProblem("~/workspace/tools/phi", tools, "phi", home), undefined);
	assert.match(folderProblem("/Users/b/workspace/toolsy", tools, "y", home), /outside tools's folder.*Use \/Users\/b\/workspace\/tools\/y/);
	// Exceptions come from config knobs.session.folderExceptions; none by default.
	const ex = [{ cwd: "~/workspace/agent-config", lead: "tools" }, { cwd: "~/workspace/mango/kestrel", lead: "ml" }];
	assert.ok(folderProblem("/Users/b/workspace/agent-config", tools, "agent-config", home), "no exception by default");
	assert.equal(folderProblem("/Users/b/workspace/agent-config", tools, "agent-config", home, ex), undefined, "agent-config under tools");
	assert.equal(folderProblem("/Users/b/workspace/mango/kestrel", ml, "kestrel", home, ex), undefined, "kestrel under ml");
	assert.ok(folderProblem("/Users/b/workspace/agent-config", ml, "agent-config", home, ex), "an exception holds only for its own lead");
	assert.ok(folderProblem("/Users/b/workspace/mango/other", ml, "other", home, ex));
	assert.equal(folderProblem("/anywhere", undefined, "desk", home), undefined, "a desk has no lead");
});

// 2026-12-25: Pi reports its own folder with links resolved (/tmp/x is /private/tmp/x on a Mac), and the folder typed was refused.
test("folder rule: a folder reached through a link counts as the folder it is", async t => {
	const { folderProblem } = await import("../../plugins/session/index.ts");
	const dir = await realpath(await mkdtemp(join(tmpdir(), "phi-folder-"))); t.after(() => rm(dir, { recursive: true, force: true }));
	await mkdir(join(dir, "real/kid"), { recursive: true }); await mkdir(join(dir, "other")); await symlink(join(dir, "real"), join(dir, "link")); await symlink(join(dir, "other"), join(dir, "real/out"));
	const lead = { name: "lead", cwd: join(dir, "real") }, linked = { name: "lead", cwd: join(dir, "link") };
	assert.equal(folderProblem(join(dir, "link/kid"), lead, "kid"), undefined, "the new folder is typed through the link");
	assert.equal(folderProblem(join(dir, "real/kid"), linked, "kid"), undefined, "the lead's folder is the link");
	assert.equal(folderProblem(join(dir, "link/new/deep"), lead, "new"), undefined, "a folder that is not there yet");
	assert.equal(folderProblem(join(dir, "real/out"), lead, "out"), undefined, "a link inside the lead's folder stays allowed");
	assert.match(folderProblem(join(dir, "other"), linked, "other"), /outside lead's folder/);
});

test("session start refuses a cwd outside the starter's folder (a meta's lead is the desk) and starts nothing", async () => {
	const h = await harness({ desk: "desk-id", live: [{ name: "desk", session: "desk-id", cwd: "/srv/desk" }] });
	await assert.rejects(h.call("session", { action: "start", name: "far", cwd: "/elsewhere", brief: "x" }), /outside .*folder/);
	await assert.rejects(h.call("session", { action: "start", name: "m", cwd: "/tmp/m", role: "meta", brief: "x" }), /outside desk's folder \/srv\/desk/);
	assert.equal(h.asked.length, 0);
	await h.call("session", { action: "start", name: "m2", cwd: "/srv/desk/m2", role: "meta", brief: "x" });
	await h.call("session", { action: "start", name: "d", cwd: "/anywhere", role: "desk", brief: "x" });
	assert.equal(h.asked.length, 2);
});

// brook 2026-12-30: one session per folder, one check in phi for every way to start a session.
const start = (h, more = {}) => h.call("session", { action: "start", name: "w", cwd: "/tmp", brief: "x", ...more });

test("session start: the hub's refusal is told as it is, and nothing is tracked", async () => {
	const h = await harness(), error = "web already has a session: site. Open it, or give it the work.";
	answers.push([409, { error, session: { id: "s1", name: "site" } }]);
	await assert.rejects(start(h), { message: error });
	assert.match(text(await h.call("session", { action: "list" })), /No sessions tracked/);
	answers.push([500, {}]);
	await assert.rejects(start(h), /refused the start \(500\)/);
	assert.equal(h.asked.length, 2, "an answer is an answer: not asked again");
});

test("session start: a lost answer is asked again with the same id; a silent hub starts nothing else", async () => {
	const h = await harness();
	answers.push("lost");
	await start(h);
	assert.equal(h.asked.length, 2); assert.equal(h.asked[0].id, h.asked[1].id);
	answers.push("lost", "lost");
	await assert.rejects(start(h, { name: "w2" }), /did not answer .*may have started/);
	assert.doesNotMatch(text(await h.call("session", { action: "list" })), /w2/);
});

test("session start: ~ is the home folder, and a dot in the name is not in the tmux name", async () => {
	const h = await harness(); h.board.push({ name: "desk", session: "desk-id", cwd: "/" });
	assert.match(text(await start(h, { name: "a.b", cwd: "~/x", role: "desk" })), /=a_b\. It is open/);
	assert.deepEqual([h.asked[0].path, h.asked[0].name, h.asked[0].tmuxName], [join(homedir(), "x"), "a.b", "a_b"]);
});
