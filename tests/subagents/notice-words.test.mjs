// @area job/subagents @speed commit
// @passes-on-base 2027-01-02: cases from core/shown-renderers and remote/session/flow-message-blocks, on pix's renderers alone; phi checks that any plugin's message is one block (phi #533)
// The words of a worker's notices, as every screen shows them: the renderer the subagents plugin registers, collapsed and expanded (Ctrl+O).
// brook 2026-12-03: "collapsed = the agent, its task summary and status/result headline; expanded = full task and full result. Same for completion
// notices." 2026-12-04: two 'workflow re-attached' notices were blocks holding only that title.
import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { createEventBus, initTheme } from "@earendil-works/pi-coding-agent";
import { SUBAGENT_MESSAGE_TYPES } from "../../node_modules/pi-subagents/src/tui/subagent-messages.js";

delete process.env.PI_SUBAGENT_CHILD; // in a worker's own shell pi-subagents registers nothing
initTheme();
const events = createEventBus(), filtered = [];
// The host's wording filter (phi's native-text): every notice pi-subagents draws has to go through it.
events.on("pix:services:query", part => Object.assign(part, { nativeComponent: c => { filtered.push(c); return c; } }));
const renderers = new Map(), pi = new Proxy({ events, registerMessageRenderer: (type, r) => renderers.set(type, r) }, { get: (o, k) => k in o ? o[k] : () => () => {} });
try { (await createJiti(import.meta.url).import("../../plugins/subagents/index.ts")).default(pi); } catch { /* renderers register first; the rest needs a real Pi */ }
const theme = { fg: (_c, s) => s, bg: (_c, s) => s, bold: s => s, italic: s => s };
const shown = (customType, content, details, ours = false) => {
	filtered.length = 0;
	const draw = expanded => renderers.get(customType)({ role: "custom", customType, display: true, timestamp: 1, content, details }, { expanded }, theme).render(200).map(l => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
	const out = { shut: draw(false), open: draw(true) };
	assert.equal(filtered.length, ours ? 0 : 2, `${customType} goes through the host's wording filter`);
	return out;
};

test("every message type of pi-subagents has a renderer that shows its text", () => {
	for (const type of SUBAGENT_MESSAGE_TYPES) { assert.ok(renderers.has(type), type); const { shut } = shown(type, `${type} body text`); assert.ok(shut.length, type); assert.doesNotMatch(shut.join("\n"), /▸/, type); }
});

test("a completion notice: agent and status collapsed; the task and the whole result expanded", () => {
	const result = Array.from({ length: 40 }, (_, i) => `finding ${i}`).join("\n");
	const { shut, open } = shown("subagent-notify", `Background task completed: **worker** (fix the relay deploy)\n\n${result}`, { runs: [{ agent: "worker", status: "completed" }] });
	assert.match(shut[0], /^\[subagent\] worker completed( \(|$)/); assert.equal(shut.length, 1, "one line; the first lines under it on the phone are phi's");
	assert.match(open.join("\n"), /fix the relay deploy/); assert.match(open.join("\n"), /finding 0\n[\s\S]*finding 39$/);
});

test("a workflow's child: its name and status", () => {
	const { shut, open } = shown("subagent-incremental-child-notify", "Workflow child completed: **task-2**\nWorkflow run: 4589f5f3\nChild run: ab97befa\nStatus: workflow still running",
		{ childKey: "task-2", outcome: "completed", inject: { kind: "subagent", summary: "Workflow child completed: task-2" } });
	assert.match(shut.join("\n"), /task-2/); assert.match(shut.join("\n"), /completed/); assert.ok(open.length >= 2, "more than a title");
});

test("a re-attached workflow: which run, and the notice itself expanded", () => {
	const { shut, open } = shown("subagent-notify", "Background task stopped: **workflow**\n\nWorkflow stopped because the extension session was replaced or reloaded.\nWorkflow run: acb40c72-84d0\nAuto-resumed as 8b992986.",
		{ runs: [{ agent: "workflow", status: "stopped", workflowRunId: "acb40c72-84d0", resumeNotice: "Auto-resumed as 8b992986." }] }, true); // pix writes this line itself
	assert.match(shut.join("\n"), /workflow acb40c72 re-attached/); assert.match(open.join("\n"), /Auto-resumed as 8b992986/);
});
