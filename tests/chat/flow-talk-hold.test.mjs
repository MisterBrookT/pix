// @area chat @speed commit
// 2027-01-02: the /talk queue gets one owner, pix; another program asks with `pix:talk:hold` before it sends. Rule: held = pix delivers it,
// once; not held = the asker sends it. While a phi from before this still puts messages on the shared queue, those and the asked ones come in one order.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "talk-hold-")); process.env.PHI_CHAT_OFF = "1";
const { default: chat } = await import("../../plugins/chat/index.ts");

function session(id, bus = new EventEmitter()) {
	const sent = [], on = {}, commands = {};
	const pi = { events: { on: (n, f) => { bus.on(n, f); }, emit: (n, x) => bus.emit(n, x) }, on: (n, f) => { (on[n] ??= []).push(f); }, registerTool() {}, registerCommand: (n, c) => { commands[n] = c; }, registerMessageRenderer() {}, getSessionName: () => id, sendMessage: m => { sent.push(m.content); } };
	const ctx = { cwd: "/w", hasUI: true, mode: "tui", isIdle: () => true, ui: { notify() {}, setStatus() {} }, sessionManager: { getSessionId: () => id, getSessionFile: () => undefined, getEntries: () => [], getBranch: () => [] } };
	chat(pi);
	const msg = n => ({ customType: "phi-foryou-input", content: `msg-${n}`, display: true });
	return { sent, bus, start: async () => { for (const f of on.session_start ?? []) await f({}, ctx); }, talk: () => commands.talk.handler("", ctx), got: () => sent.flatMap(t => String(t).match(/msg-\d+/g) ?? []),
		ask: n => { const q = { message: msg(n), options: { triggerTurn: true, deliverAs: "followUp" } }; pi.events.emit("pix:talk:hold", q); if (!q.held) pi.sendMessage(q.message); return q.held === true; },
		/** As a phi from before this does it: its own copy of the queue code, on the same state in the process. */
		before: n => { const t = globalThis.__phiTalk; if (!t.on) return pi.sendMessage(msg(n)); t.seq = (t.seq ?? 0) + 1; t.queue.push({ id: `q${t.seq}`, at: Date.now(), m: msg(n), o: { triggerTurn: true } }); } };
}

test("/talk off: not held, the asker sends; on: held and delivered once at the end, in order with what an older phi queued", async () => {
	const s = session("hold"); await s.start();
	assert.equal(s.ask(1), false); assert.deepEqual(s.got(), ["msg-1"]);
	await s.talk(); s.before(2); assert.equal(s.ask(3), true); s.before(4); assert.equal(s.ask(5), true); assert.deepEqual(s.got(), ["msg-1"]);
	await s.talk(); assert.deepEqual(s.got(), ["msg-1", "msg-2", "msg-3", "msg-4", "msg-5"]); assert.equal(s.ask(6), false);
});

test("a hook left from before a /reload does not hold it a second time; what has no message is not held", async () => {
	const a = session("twice"); await a.start(); await a.talk(); const b = session("twice", a.bus); await b.start();
	assert.equal(b.ask(1), true); await b.talk(); assert.deepEqual([...a.got(), ...b.got()], ["msg-1"]);
	await b.talk(); for (const q of [undefined, {}, { message: {} }]) { a.bus.emit("pix:talk:hold", q); assert.notEqual(q?.held, true); } await b.talk();
});
