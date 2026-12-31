// @area job/subagents @speed commit
// @passes-on-base 2027-01-01: checks moved here from todo-list.test.mjs; no plugin code changed
// phi's page draws pix's todo rows with the same plain marks as the Mac (todo-list.test.mjs). Needs a phi checkout.
import test from "node:test";
import assert from "node:assert/strict";

test("phone todo list uses the same plain marks (no ○ or ◐)", async () => {
	const { remoteAppHtml: web } = await import("../../plugins/remote/web/build.ts");
	assert.doesNotMatch(web, /todo-list li[^{]*::before\{content:"[○◐]"/);
	assert.match(web, /todo-list li\.active::before\{content:">"/);
	assert.match(web, /class="td-n">'\+esc\(t\.id\)/);
});
