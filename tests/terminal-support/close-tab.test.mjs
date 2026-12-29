// @area ui-mac @speed commit
// @passes-on-base it only drops a test of phi's own Otty CLI choice, which phi #397 removes
// brook 11-08: when a Pi exits (/quit, crash), its Otty tab closes too; the sidebar shows only live Pis.
import test from "node:test";
import assert from "node:assert/strict";
import terminalSupport from "../../plugins/terminal-support/index.ts";
import { closeOwnPaneLater } from "../../plugins/terminal-support/close-tab.ts";

test("/quit closes its own pane, detached, a moment later", () => {
	const calls = [];
	assert.equal(closeOwnPaneLater("p_1a1b_2b", "otty", (c, a) => calls.push([c, a])), true);
	assert.match(calls[0][1][1], /sleep 1; otty pane close p_1a1b_2b --force -y/);
	assert.equal(closeOwnPaneLater(undefined, "otty", () => calls.push(1)), false, "not in Otty: nothing");
	assert.equal(closeOwnPaneLater("p_x; rm -rf /", "otty", () => calls.push(1)), false, "odd id: nothing");
});

// phi 2026-12-29: a session that goes to sleep quits Pi too, but it is not over: brook's tab stays.
test("quit closes the tab; going to sleep does not", t => {
	const keep = { ...process.env }; t.after(() => { process.env = keep; });
	Object.assign(process.env, { TERM: "xterm-256color", TERM_PROGRAM: "otty" }); delete process.env.TMUX; delete process.env.SSH_CONNECTION;
	const on = {}; let closed = 0;
	terminalSupport({ on: (e, f) => { on[e] = f; }, events: { on() {}, emit() {} } }, () => { closed++; });
	on.session_start({}, { mode: "tui", ui: { setWidget() {} } });
	process.env.PHI_SLEEPING = "1"; on.session_shutdown({ reason: "quit" }); assert.equal(closed, 0);
	delete process.env.PHI_SLEEPING; on.session_shutdown({ reason: "quit" }); assert.equal(closed, 1);
});
