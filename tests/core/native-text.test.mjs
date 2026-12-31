// @area tools @speed commit
// brook 2026-12-11: "every extra extension like subagents should move to phi-brook": these cases moved from phi's tests/core/native-text.test.mjs with the plugins they test.
// @passes-on-base 2027-01-01: only the file list changed; phi scans its own files (its tests/core/native-text.test.mjs)
// brook 11-14 (AI-slop rescan): "match native pi exactly". Every row Phi draws on the Mac and the phone has no "·"
// separator and no "click to ..." hint; every collapsed thing says Pi's "... (N more lines, ctrl+o to expand)". Upstream
// pi-subagents rows (tool results, messages, widgets, the open subagent view) pass through phi's core/native-text.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("snapshot scan: the strings pix draws carry no '·' or 'click to'", () => {
	const files = ["plugins/shared/subagent-line.ts", "plugins/subagents/subagent-widget.ts", "plugins/job/index.ts", "plugins/footer/status-text.ts"];
	for (const f of files) {
		const strings = [...readFileSync(new URL(`../../${f}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map(m => m[2]);
		for (const s of strings) assert.doesNotMatch(s, /·|click to|Ctrl\+O to/, `${f}: ${s}`);
	}
});
