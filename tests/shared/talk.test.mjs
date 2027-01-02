// @area chat @speed commit
// @passes-on-base 2027-01-02: only the case on phi's copy of the open questions is gone; core/ask-question has it through the real phone route
// /talk in plain Pi, without phi. What phi sends during it: chat/flow-talk-from-both (phi's real sender) and chat/flow-talk-hold.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "pix-talk-"));
const talk = await import("../../plugins/shared/talk.ts");
const { talkQueued } = await import("../../plugins/shared/talk.ts");
const { talkVia } = await import("../../plugins/shared/talk-send.ts");
const { default: chat } = await import("../../plugins/chat/index.ts");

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
