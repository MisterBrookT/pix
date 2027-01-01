// @area scripts @speed pr
// Nightly 2027-01-01 (agent-config#170): a file tagged real keeps the user's home, where a test may not read ~/.phi. Since #217 the
// import of test-run.mjs read it for the timing log's path, so flow-steer-resume-integration ended before its first test. That one runs
// only at night; this runs a small file the same way on every PR: it must pass, and its row must reach the runner's own log.
// (The tag itself must not stand in these first lines: hermetic.mjs would take this file for one.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runFiles } from "../../scripts/test-run.mjs";

test("a @real file that waits for a subagent runs, and its wait is in the runner's timing log", async () => {
	const dir = mkdtempSync(join(tmpdir(), "real-")), file = join(dir, "small.test.mjs"), log = join(dir, "timings.jsonl");
	const url = f => JSON.stringify(pathToFileURL(resolve(f)).href);
	writeFileSync(file, `// @real
import ${url("tests/helpers/real-temp.mjs")};
import test from "node:test";
import { childStart } from ${url("tests/helpers/child-start.mjs")};
test("waits", () => childStart("small", () => true, () => undefined));
`);
	const kept = { ...process.env };
	process.env.HOME = userInfo().homedir; // as the nightly starts it: the user's own home, no PHI_HOME
	for (const k of ["PHI_HOME", "PIX_HOME", "PHI_TIMINGS"]) delete process.env[k];
	let r;
	const said = [];
	try { r = await runFiles([file], { log, rerun: false, print: s => said.push(s) }); }
	finally { for (const k of ["HOME", "PHI_HOME", "PIX_HOME", "PHI_TIMINGS"]) if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
	assert.ok(r.ok, said.join("\n"));
	const names = readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l).name);
	assert.deepEqual(names, ["subagent small", file]);
});
