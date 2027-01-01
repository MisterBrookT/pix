// @area job/subagents @speed pr
// @passes-on-base 2027-01-02: pix's own sender instead of phi's; the phone case moved to joins-with-phi.test.mjs; the rest is as it was
// brook 11-09 "transparency": everything Phi injects into a session's context is also visible to brook in the transcript,
// on Mac, iPad and iPhone. One code path (plugins/shared/injection.ts) sends it, and that path always renders: Pi's "[kind]"
// box with the summary, expanding to the full text (Mac: ctrl+o; phone: the same text as a message block, tap).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import { injection, renderInjection } from "../../plugins/shared/injection.ts";
import { FORYOU_INPUT } from "../../plugins/foryou/message-kind.ts";
import { createStateReminder } from "../../plugins/todo/state-reminder.ts";
import registerBackground from "../../plugins/job/index.ts";
import { createJiti } from "jiti";
const { visibleSubagentSend } = await createJiti(import.meta.url).import("../../plugins/subagents/index.ts");

const theme = { fg: (_c, s) => s, bg: (_c, s) => s, bold: s => s };
const fakePi = () => {
	const sent = [], renderers = new Map(), handlers = new Map();
	return { sent, renderers, handlers, pi: {
		events: createEventBus(), on: (n, h) => handlers.set(n, h), registerTool() {}, registerCommand() {},
		registerMessageRenderer: (k, f) => renderers.set(k, f), sendMessage: (m, o) => sent.push({ m, o }), getActiveTools: () => [],
	} };
};
/** The Mac row of a sent message: its registered renderer, collapsed and expanded. */
const macRow = (renderers, m) => {
	const r = renderers.get(m.customType);
	assert.ok(r, `${m.customType} has a Mac renderer`);
	// Pi's box (brook 11-17): "[kind]" label row, then the text; read back as "kind: summary" for the checks below.
	const rows = (o) => r(m, o, theme).render(200).map(x => x.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
	const flat = (o) => { const [label, ...rest] = rows(o); const k = /^\[(.*)\]$/.exec(label ?? ""); return k ? `${k[1]}: ${rest.join("\n").replace(/ \(ctrl\+o to expand\)$/, "")}` : [label, ...rest].join("\n"); };
	return { shut: flat({ expanded: false }), open: flat({ expanded: true }) };
};
const visible = (m) => { assert.equal(m.display, true, `${m.customType} is visible`); assert.ok(m.details?.inject, `${m.customType} is marked as an injection`); };

test("4u input: a visible row on the Mac", () => {
	const { pi, sent, renderers } = fakePi();
	injection(pi, FORYOU_INPUT)({ kind: "4u", summary: "New messages, WeChat, 2 marked", text: "[4u: new messages, 2026-11-09 10:00]\n### WeChat\nhi" });
	visible(sent[0].m);
	assert.equal(macRow(renderers, sent[0].m).shut, "4u: New messages, WeChat, 2 marked");
});

test("todo reminder (\"Plan unchanged for 3 working turns\") is a visible muted row on the Mac", () => {
	for (const [type, kind, text, summary] of [
		["phi-todo-state", "todo reminder", "[CURRENT TODO STATE]\nPlan unchanged for 3 working turns.\n[active] #1 x", "plan unchanged 3 turns"],
	]) {
		const { pi, sent, renderers } = fakePi();
		createStateReminder(pi, type, kind).publish(text, summary, true);
		visible(sent[0].m);
		assert.equal(sent[0].m.content, text, "the model still reads the full text");
		const row = macRow(renderers, sent[0].m);
		assert.equal(row.shut, `${kind}: ${summary}`);
		assert.match(row.open, /\[CURRENT /);
	}
});

// brook 11-18: no per-request background status at all; quiet checks still go through the one clock.
test("background: quiet checks go through the one check clock; running work adds no status row", () => {
	const { pi, sent, handlers } = fakePi();
	registerBackground(pi);
	const ctx = { sessionManager: { getSessionId: () => "s", getBranch: () => [], getEntries: () => [] }, hasUI: false, ui: { setStatus() {}, notify() {} } };
	handlers.get("session_start")?.({}, ctx);
	pi.events.emit("subagent:async-started", { id: "r1", sessionId: "s", mode: "single", agents: ["worker"] });
	assert.match(readFileSync(new URL("../../plugins/job/index.ts", import.meta.url), "utf8"), /sharedClock\(pi/);
	assert.equal(handlers.get("context")({ messages: [{ role: "user", content: "go" }] }), undefined);
	assert.equal(sent.length, 0);
});

test("subagent completion that upstream hides (display:false) becomes a visible injection row", () => {
	const got = [];
	const send = visibleSubagentSend((m, o) => got.push(m));
	send({ customType: "subagent-notify", content: "Background task completed: **worker**\n\nall done", display: false }, { triggerTurn: true });
	visible(got[0]);
	// brook 11-17: Pi's own custom-message box, "[kind]" label then the summary, like [compaction].
	const rows = renderInjection(got[0], { expanded: false }, theme).render(200).map(r => r.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
	assert.deepEqual(rows, ["[subagent]", "Background task completed: worker (ctrl+o to expand)"]);
	send({ customType: "subagent-notify", content: "Background task failed: **worker**", display: true });
	assert.equal(got[1].details, undefined, "already-visible notices keep their own card");
});

test("source scan: no plugin sends hidden context or Phi text as brook's own message outside injection.ts", () => {
	const files = [], walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.ts$/.test(f) && !/remote-web|vendor/.test(f)) files.push(p); } };
	walk(new URL("../../plugins", import.meta.url).pathname);
	const bad = [];
	for (const p of files) {
		if (p.endsWith("shared/injection.ts")) continue;
		const src = readFileSync(p, "utf8");
		// No hidden message objects handed to Pi (brook 11-18 dropped the last one, the per-request background status).
		for (const m of src.matchAll(/display:\s*false/g)) {
			bad.push(`${p}: display:false`);
		}
		for (const m of src.matchAll(/sendUserMessage\(([^)]{0,120})/g)) if (/\[(CURRENT|4u:)/.test(m[1])) bad.push(`${p}: Phi text as a user message`);
		for (const m of src.matchAll(/sendMessage\(\{[^}]{0,300}/g)) if (/\[CURRENT /.test(m[0])) bad.push(`${p}: state text outside inject`);
	}
	const reminder = readFileSync(new URL("../../plugins/todo/state-reminder.ts", import.meta.url), "utf8");
	assert.doesNotMatch(reminder, /pi\.sendMessage/, "state reminders send through inject");
	assert.deepEqual(bad, []);
});
