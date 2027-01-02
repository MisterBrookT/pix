// @area chat @speed commit @both
// @passes-on-base it pins what /talk does before and after the queue gets one owner (2027-01-02); the fake session now records what it gets, as Pi does
// The risk of that change: a message lost, doubled or out of order during /talk. So messages come from both here, phi's through its
// own sender and pix's through pix's, and only what the session gets is looked at, never the queue's shape: the test must hold on both sides of the change.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "talk-both-"));
process.env.PHI_CHAT_OFF = "1";

/** What is in each session's file: a message it got is an entry there, also after a restart. Without that pix sends a kept one again (shared/kept.ts). */
const files = new Map();
/** One loaded copy of both, as after a start or a /reload: new modules, one bus, one session. */
async function load(id) {
	const j = createJiti(import.meta.url, { moduleCache: false }), on = {}, bus = {}, commands = {}, sent = [], notes = [], file = files.get(id) ?? files.set(id, []).get(id);
	const pi = { events: { on: (n, f) => { (bus[n] ??= []).push(f); return () => {}; }, emit: (n, x) => { for (const f of bus[n] ?? []) f(x); } }, on: (n, f) => { (on[n] ??= []).push(f); }, registerTool() {},
		registerCommand: (n, c) => { commands[n] = c; }, registerMessageRenderer() {}, getSessionName: () => id, sendMessage: (m, o) => { sent.push({ text: m.content, o }); file.push({ type: "custom_message", customType: m.customType, content: m.content, details: m.details }); } };
	const ctx = { cwd: `/w/${id}`, hasUI: true, mode: "tui", isIdle: () => true, ui: { notify: t => notes.push(t), setStatus() {} },
		sessionManager: { getSessionId: () => id, getSessionFile: () => undefined, getEntries: () => file, getBranch: () => file } };
	await j.import("../../plugins/foryou/message-kind.ts");
	(await j.import("../../plugins/chat/index.ts")).default(pi);
	const fromPhi = (await j.import("../../plugins/core/inject.ts")).kindInjector(pi), { talkVia } = await j.import("../../plugins/shared/talk-send.ts");
	for (const f of on.session_start ?? []) await f({}, ctx);
	return { sent, notes, talk: () => commands.talk.handler("", ctx), stop: async () => { for (const f of on.session_shutdown ?? []) await f({}, ctx); },
		phi: n => fromPhi(`[4u: new messages, 10:0${n}] Parker: phi-${n}`, { triggerTurn: true, deliverAs: "followUp" }), tap: n => fromPhi(`[4u: brook tapped phi-${n}]`, { triggerTurn: true }),
		pix: n => talkVia(pi)({ customType: "phi-chat", content: `[chat from tools] pix-${n}`, display: true }, { triggerTurn: true, deliverAs: "followUp" }) };
}
/** The messages a session got, in order, whatever they were wrapped in. */
const got = (...sessions) => sessions.flatMap(s => s.sent.flatMap(m => String(m.text).match(/(?:phi|pix)-\d+/g) ?? []));
/** A restart: a new process has nothing left of the old one in memory. */
const forget = () => { for (const k of Object.keys(globalThis)) if (/^__(phi|pix)/.test(k)) delete globalThis[k]; };
const fresh = async id => { forget(); return load(id); };

test("messages from phi and pix during /talk come after it, each once, in the order they came, as one turn", async () => {
	const s = await fresh("order");
	s.phi(1); s.pix(2); assert.deepEqual(got(s), ["phi-1", "pix-2"], "off: at once"); s.sent.length = 0;
	await s.talk(); s.pix(1); s.phi(2); s.phi(3); s.pix(4); s.phi(5); assert.deepEqual(got(s), [], "on: nothing comes in");
	await s.talk(); assert.deepEqual(got(s), ["pix-1", "phi-2", "phi-3", "pix-4", "phi-5"]);
	assert.equal(s.sent.filter(m => m.o?.triggerTurn).length, 1); assert.match(s.notes.at(-1), /5 waiting messages/);
	s.phi(6); s.pix(7); assert.deepEqual(got(s).slice(5), ["phi-6", "pix-7"], "off again: at once");
	await s.talk(); await s.talk(); assert.equal(got(s).length, 7, "nothing is sent a second time");
});

test("what brook taps goes straight in while the others wait", async () => {
	const s = await fresh("tap"); await s.talk();
	s.phi(1); s.tap(2); s.pix(3); assert.deepEqual(got(s), ["phi-2"]);
	await s.talk(); assert.deepEqual(got(s), ["phi-2", "phi-1", "pix-3"]);
});

for (const [name, next] of [["/reload", load], ["restart", fresh]]) test(`a ${name} during /talk: still on, and what came before and after it comes once, in order`, async () => {
	const a = await fresh(name); await a.talk(); a.phi(1); a.pix(2); await a.stop();
	const b = await next(name); b.pix(3); b.phi(4); assert.deepEqual(got(a, b), [], "still on");
	await b.talk(); assert.deepEqual(got(a, b), ["phi-1", "pix-2", "pix-3", "phi-4"]); await b.stop();
	const c = await next(name); assert.deepEqual(got(c), [], "not again after the next one"); c.phi(5); c.pix(6); assert.deepEqual(got(c), ["phi-5", "pix-6"], "and it is off");
});
