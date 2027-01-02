// @area chat @speed commit @both
// @passes-on-base 2027-01-02: only the part on phi's own copy of the queue is gone, with that copy; the rest is the same
// 2026-12-25 (milestone 5): pi-x has its own talk mode, open-question list and presence rule. phi has copies of the last two, and both run
// in one Pi process on the same state: what one registers, the other must see. /talk has one owner since 2027-01-02, pix: what phi sends
// during it is in chat/flow-talk-from-both (phi's real sender) and chat/flow-talk-hold (also a phi from before that).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "pix-talk-"));
const talk = await import("../../plugins/shared/talk.ts");
const { talkQueued } = await import("../../plugins/shared/talk.ts");
const { talkVia } = await import("../../plugins/shared/talk-send.ts");
const { openQuestions, trackQuestion } = await import("../../plugins/shared/open-questions.ts");
const { brookOnline, markBrookMessage } = await import("../../plugins/shared/presence.ts");
const { default: chat } = await import("../../plugins/chat/index.ts");
const phi = { questions: await import("../../plugins/core/question-events.ts"), presence: await import("../../plugins/core/ask-timeout.ts") };

test("plain Pi: /talk holds a message, talk_queue lists it, /talk again delivers it", async () => {
	const sent = [], commands = {}, tools = {}, notes = [];
	const pi = { events: { on() {}, emit() {} }, on() {}, registerTool: t => { tools[t.name] = t; }, registerCommand: (n, c) => { commands[n] = c; }, registerMessageRenderer() {}, sendMessage: m => { sent.push(m); } };
	chat(pi);
	const ctx = { ui: { notify: t => notes.push(t), setStatus() {} } };
	await commands.talk.handler("", ctx);
	talkVia(pi)({ customType: "phi-chat", content: "PR is green", display: true }, { triggerTurn: true });
	assert.equal(sent.length, 0);
	assert.match((await tools.talk_queue.execute("1", { action: "list" })).content[0].text, /chat: PR is green/);
	await commands.talk.handler("", ctx);
	assert.equal(sent.length, 1);
	assert.match(sent[0].content, /PR is green/);
	assert.match(notes.join(" "), /Talk on.*Talk off: 1 waiting message delivered/);
});

test("the queue says how many wait, and comes as one batch", () => {
	const got = [];
	talk.loadTalk("s", m => got.push(m)); talk.setTalk(true);
	talk.talkSend(m => got.push(m), { customType: "phi-foryou-input", content: "one" });
	talk.talkSend(m => got.push(m), { customType: "phi-chat", content: "two" });
	assert.equal(got.length, 0); assert.equal(talkQueued(), 2); assert.equal(talk.talkQueueText(), "queue 2");
	assert.equal(talk.setTalk(false).delivered, 2); assert.equal(got.length, 1, "one batch"); assert.equal(talk.talkOn(), false);
});

test("phi's copies and ours share one state in the process: open questions, and when brook last wrote", () => {
	let stopped = 0;
	const drop = trackQuestion({ id: "q", session: "s", question: "Ship?", options: [], answer() {}, cancel: () => { stopped++; } });
	assert.equal(phi.questions.openQuestions("s").length, 1);
	assert.equal(phi.questions.cancelQuestions("s"), 1);
	assert.equal(stopped, 1, "phi's Stop reaches our picker");
	drop();
	assert.equal(openQuestions().length, 0);
	markBrookMessage(Date.now() - 31 * 60_000);
	assert.equal(brookOnline(), false);
	phi.presence.markBrookMessage();
	assert.equal(brookOnline(), true, "a phone message counts here too");
});
