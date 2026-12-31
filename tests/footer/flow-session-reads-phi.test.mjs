// @area ui-mac @speed commit
// @passes-on-base 2027-01-01: moved here from flow-typing-perf.test.mjs, which now runs without phi; the check is the same
// phi's half of "plugins read the session only through session-cache.ts" (brook 11-09): a whole-session read costs milliseconds
// in a long session, so each one in phi's plugins is listed with why it is not on a render or key path. Needs phi's files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ALLOWED = {
	"plugins/core/session-cache.ts": "Phi's own memoized helper",
	"plugins/core/capabilities.ts": "restore on session_start / tree change",
	"plugins/core/tool.ts": "only when the user runs /tool restore",
	"plugins/core/tool-overrides.ts": "readOverrides has no callers in plugins/; not on a render path",
	"plugins/remote/mac/reopen.ts": "reopens a saved session at hub start, reads only the first line of its file",
};
test("phi's plugins read the session only at a listed call site that is not a render", () => {
	const root = fileURLToPath(new URL("../../", import.meta.url));
	const read = /\.(getEntries|getBranch|getContextUsage)\??\.?\(|readFileSync\([^)]*(getSessionFile|jsonl\b)/;
	const found = ["plugins/core", "plugins/remote"].flatMap(d => readdirSync(`${root}${d}/`, { recursive: true }).map(f => `${d}/${f}`)).filter(f => f.endsWith(".ts"))
		.filter(f => readFileSync(root + f, "utf8").split("\n").some(l => read.test(l) && !/^\s*(\/\/|\*)/.test(l)));
	// phi may drop a read before this list does, or the two repos could only change together.
	const listed = Object.keys(ALLOWED).filter(f => found.includes(f) || !f.startsWith("plugins/remote/"));
	assert.deepEqual(found.sort(), listed.sort(), "read through session-cache.ts, or list the call site with its reason");
});
