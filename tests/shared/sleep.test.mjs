// @area core @speed commit
// phi 2026-12-29: a session nobody uses ends its process and comes back when needed. phi asks these plugins on the session's bus
// whether something still runs; a wrong "no" loses work.
import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { createEventBus, SessionManager } from "@earendil-works/pi-coding-agent";
import registerJob from "../../plugins/job/index.ts";
import registerQuestion from "../../plugins/question/index.ts";
import registerComputer from "../../plugins/computer/index.ts";
import { createCheckClock } from "../../plugins/shared/check-clock.ts";
import { trackQuestion } from "../../plugins/shared/open-questions.ts";

const { registerSubagentLines } = await createJiti(import.meta.url).import("../../plugins/subagents/index.ts");
const M = 60_000;
/** One Pi process of a session: `session` is what is on disk, shared by the processes that follow each other. */
function pi(load, session = SessionManager.inMemory()) {
	const handlers = {}, tools = {}, sent = [], bus = createEventBus();
	const api = { events: bus, on: (e, f) => (handlers[e] ??= []).push(f), registerTool: x => { tools[x.name] = x; }, registerCommand() {}, registerMessageRenderer() {},
		getActiveTools: () => [], setActiveTools() {}, getAllTools: () => [], sendMessage: (message, options) => sent.push({ message, options }), appendEntry: (type, data) => session.appendCustomEntry(type, data) };
	const ctx = { cwd: process.cwd(), mode: "tui", hasUI: true, sessionManager: session, thinkingLevel: "off", isIdle: () => true, ui: { notify() {}, setStatus() {}, setWidget() {}, setWorkingVisible() {} } };
	load(api);
	const emit = async (e, x = {}) => { for (const f of handlers[e] ?? []) await f(x, ctx); };
	return { tools, sent, session, emit, ctx, call: (name, args) => tools[name].execute("t", args, undefined, undefined, ctx), ask: () => { const bag = {}; bus.emit("pix:busy:query", bag); return bag; } };
}
async function asSleep(f) { process.env.PHI_SLEEPING = "1"; try { await f(); } finally { delete process.env.PHI_SLEEPING; } }
/** Another process has an empty global memory. */
const newProcess = () => globalThis[Symbol.for("phi.check-schedules")]?.clear();

test("jobs: busy while one runs, with the time of the next check", async () => {
	const p = pi(registerJob); await p.emit("session_start");
	assert.deepEqual(p.ask().jobs, { busy: undefined, due: undefined });
	const from = Date.now();
	const id = (await p.call("job", { action: "start", command: "sleep 30" })).details.id;
	assert.equal(p.ask().jobs.busy, "a job runs"); assert.ok(p.ask().jobs.due >= from + 30 * M);
	await p.call("job", { action: "stop", id });
	assert.equal(p.ask().jobs.busy, undefined);
	await p.emit("session_shutdown", { reason: "quit" });
});

test("questions: busy while this session's picker is open", async () => {
	const p = pi(registerQuestion); await p.emit("session_start");
	const add = session => trackQuestion({ id: `q-${session}`, session, question: "Which?", options: [], answer() {}, cancel() {} });
	const other = add("another-session"); assert.equal(p.ask().questions.busy, undefined); other();
	const mine = add(p.session.getSessionId()); assert.equal(p.ask().questions.busy, "a question is open");
	mine(); assert.equal(p.ask().questions.busy, undefined);
});

test("subagents: unknown until the session has started, then free with none running", async () => {
	const p = pi(registerSubagentLines);
	assert.equal(p.ask().subagents.busy, "it is starting");
	await p.emit("session_start"); assert.deepEqual(p.ask().subagents, { busy: undefined });
});

test("computer: busy from the browser it opened", async () => {
	const state = async () => ({ content: [], details: { stateId: "s1", tree: "" } });
	const backend = new Proxy({ then: undefined, ensureComputerUseReady: async () => {} }, { get: (t, k) => k in t ? t[k] : state });
	const p = pi(api => registerComputer(api, { backend })); await p.emit("session_start");
	await p.call("computer", { script: "return 1" }); assert.equal(p.ask().computer.busy, undefined);
	await p.call("computer", { script: "await cua.look({ url: 'https://example.com' })" });
	assert.equal(p.ask().computer.busy, "a browser is open");
});

test("a check that was due comes after the sleep, once; a schedule from an older sleep is not used", async () => {
	let now = 1_000_000;
	const clock = saved => { const sent = [], timers = { setTimeout: f => { timers.f = f; return 1; }, clearTimeout: () => { timers.f = undefined; } };
		const c = createCheckClock({ send: t => sent.push(t), timers, now: () => now }); c.session("s", saved); return { c, sent, timers }; };
	const wait = { open: () => 1, cover: () => ["a wait"] };
	const a = clock(); assert.equal(a.c.schedule(), undefined, "nothing open: nothing to keep");
	a.c.source("x", wait); a.c.pick(45); const kept = a.c.schedule();
	assert.equal(kept.next, now + 45 * M);
	now += 46 * M; newProcess();
	const b = clock(kept); b.c.source("x", wait); b.timers.f();
	assert.equal(b.sent.length, 1); assert.equal(b.c.next(), kept.next + 30 * M);
	now += 1; newProcess();
	const fresh = clock(); fresh.c.source("x", wait); assert.equal(fresh.c.next(), now + 30 * M);
});

test("the job plugin writes the schedule when it goes to sleep and reads it at the next start, until the session has worked", async () => {
	const session = SessionManager.inMemory();
	const withWait = api => { registerJob(api); const q = {}; api.events.emit("pix:check-clock:query", q); q.clock.source("sessions", { open: () => 1, cover: () => ["a session"] }); };
	const first = pi(withWait, session); await first.emit("session_start"); await first.call("check", { minutes: 50 });
	const due = first.ask().jobs.due;
	await asSleep(() => first.emit("session_shutdown", { reason: "quit" })); newProcess();
	const second = pi(withWait, session); await second.emit("session_start");
	assert.equal(second.ask().jobs.due, due);
	await second.emit("session_shutdown", { reason: "quit" }); newProcess();
	session.appendMessage({ role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: Date.now() });
	const third = pi(withWait, session); await third.emit("session_start");
	assert.ok(third.ask().jobs.due < due, "a fresh 30 min");
	await third.emit("session_shutdown", { reason: "quit" });
});
