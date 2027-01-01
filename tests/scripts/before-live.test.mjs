// @area tools @speed commit
// tools 2027-01-02: what looks at a version before it goes live only reports. Good, bad, a crash, a missing script and the limit
// each have their own words in the log, and nothing it started stays behind.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeLive } from "../../scripts/before-live.mjs";

const dir = mkdtempSync(join(tmpdir(), "before-")); let n = 0;
const script = (text, mode = 0o755) => { const f = join(dir, `s${n++}`); writeFileSync(f, `#!/bin/sh\n${text}\n`, { mode }); return f; };

test("good, bad, a crash, a missing script and one that may not run each have their own words; it gets the version's folder", async () => {
	assert.match(await beforeLive(script('echo "looked at $1"'), "/releases/abc"), /^good, \d+ s: looked at \/releases\/abc$/);
	assert.match(await beforeLive(script("echo bad pair; echo board; exit 3"), dir), /^bad, \d+ s: bad pair \| board$/);
	assert.match(await beforeLive(script("echo first; echo the reason >&2; exit 2"), dir), /^broken, \d+ s, exit 2: the reason$/);
	assert.match(await beforeLive(script("exec /no/such/check.py"), dir), /^broken, \d+ s, exit 12\d: .*(no such file|not found)/i);
	assert.match(await beforeLive(script("kill -9 $$"), dir), /^broken, \d+ s, exit SIGKILL: it said nothing$/);
	const link = join(dir, "link"); symlinkSync("/no/such/script", link); assert.match(await beforeLive(link, dir), /^broken: .*ENOENT/);
	assert.match(await beforeLive(script("", 0o644), dir), /^broken: .*EACCES/);
});

test("the limit: broken, time to clean up, and nothing it started stays, also what does not listen", async () => {
	const gone = pid => { try { process.kill(pid, 0); return false; } catch { return true; } };
	const polite = join(dir, "polite.mjs"), cleaned = join(dir, "cleaned");
	writeFileSync(polite, `import { writeFileSync } from "node:fs"; process.on("SIGTERM", () => setTimeout(() => { writeFileSync(${JSON.stringify(cleaned)}, ""); process.exit(0); }, 200)); console.log("waiting for other tests"); setInterval(() => {}, 1000);`);
	assert.equal(await beforeLive(script(`"${process.execPath}" "${polite}"`), dir, { limit: 1000, grace: 5000 }), "broken, no answer after 1 s: waiting for other tests"); assert.ok(existsSync(cleaned), "it cleaned up");
	const pid = join(dir, "pid"), start = Date.now(), id = () => Number(readFileSync(pid, "utf8"));
	assert.match(await beforeLive(script(`(trap "" TERM; while :; do sleep 0.1; done) & echo $! > "${pid}"; wait`), dir, { limit: 1500, grace: 300 }), /^broken, no answer/); assert.ok(Date.now() - start < 6000);
	for (let i = 0; i < 40 && !gone(id()); i++) await new Promise(r => setTimeout(r, 25)); assert.ok(gone(id()));
});
