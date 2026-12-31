// @area ui-phone @speed commit
// @passes-on-base 2027-01-01: only cases taken out: phi tests its tool blocks itself (its tests/core/shown-renderers.test.mjs); this one needs pi-subagents
// brook 2026-12-03: "tool calls on the phone/iPad page use ad-hoc renderings (e.g. a green block 'chat send 4u' plus raw
// result text). Make them follow Pi's official tool block, with no per-tool ad-hoc views ... Tools that define
// renderCall/renderResult: reuse their rendered text, don't hand-code per tool." And for subagent messages: "collapsed =
// the agent, its task summary and status/result headline; expanded = full task and full result. Same for completion notices."
import test from "node:test";
import assert from "node:assert/strict";
import { CustomMessageComponent, initTheme } from "@earendil-works/pi-coding-agent";
import * as shownRenderers from "../../plugins/core/shown-renderers.ts";
import { renderSubagentMessage } from "../../node_modules/pi-subagents/src/tui/subagent-messages.js";
import { registerMessageRenderer } from "../../plugins/core/shown-renderers.ts";
import { remoteMessages } from "../../plugins/remote/session/remote-state.ts";

initTheme();
// phi's server no longer loads Pi: a session hands its message box over (phi #483). `?.`: phi before that has no such call.
shownRenderers.recordMessageBox?.(CustomMessageComponent);

test("a subagent completion notice is one block: agent, status and task collapsed; the full result expanded", () => {
	registerMessageRenderer({ registerMessageRenderer() {} }, "subagent-notify", renderSubagentMessage);
	const result = Array.from({ length: 40 }, (_, i) => `finding ${i}`).join("\n");
	const [m] = remoteMessages([{ role: "custom", customType: "subagent-notify", display: true, timestamp: 1,
		content: `Background task completed: **worker** (fix the relay deploy)\n\n${result}`, details: { runs: [{ agent: "worker", status: "completed" }] } }]);
	assert.equal(m.background, undefined, "no ad-hoc background card");
	const [head] = m.block.preview.split("\n");
	assert.equal(head, "[subagent] worker completed");
	assert.match(m.block.preview, /fix the relay deploy/, "the task shows collapsed");
	assert.match(m.block.preview, /more lines, ctrl\+o to expand\)$/);
	assert.doesNotMatch(m.block.preview, /finding 39/);
	assert.match(m.block.full, /finding 0\n[\s\S]*finding 39$/, "expanded: the whole result");
	assert.doesNotMatch(m.block.preview + m.block.full, /·|click to expand/, "native Pi wording");
});
