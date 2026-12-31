// @area health @speed commit
// hub 12-14: `memory` is about pressure, not about swap used; it closes after 3 good samples.
// 4u decision: and `disk` (below 15 GB free, hysteresis +2 GB) health checks with injected readers.
import test from "node:test";
import assert from "node:assert/strict";
const R = await import("../../plugins/health/resources.ts");
const { CHECKS } = await import("../../plugins/health/runner.ts");
const GB = 1024 ** 3;
const MIN = 60_000, T = 10 * MIN, MIN_FREE = 15 * GB, MARGIN = 2 * GB;
const ok = (i, x = {}) => ({ at: i * T, pressure: 1, swapUsed: 9 * GB, procs: [{ pid: 7, rss: GB, comm: "node" }], ...x });
const mem = () => { let st; return s => R.checkMemory({ read: () => s, state: () => st, save: x => { st = x; } }); };
const quiet = { held: {}, critical: {} };

test("memory noise: 9 GB swap, normal pressure, no growth never alerts", () => {
	const run = mem();
	for (let i = 0; i < 20; i++) assert.deepEqual(run(ok(i)), quiet);
});
// brook 2027-01-01 ("less noise"): only when critical or not clearing by itself. Before: warn for 15 min, a process +3 GB or swap +4 GB.
test("memory: critical is told at once and is over when the pressure is normal; the other rule keeps still beside it", () => {
	const run = mem(), first = run(ok(0, { pressure: R.PRESSURE_CRITICAL }));
	assert.match(first.critical.fail, /critically short; biggest: pid 7 node at 1\.0 GB/); assert.deepEqual(first.held, { skip: true });
	assert.ok(run(ok(1, { pressure: 2 })).critical.fail, "a little better is not over");
	assert.deepEqual(run(ok(2)), quiet);
});
test("memory: short pressure is told only when it held for 30 min, with one text, and closes after 3 good samples", () => {
	const run = mem(), warn = i => run(ok(i, { pressure: 2 }));
	for (let i = 0; i < 3; i++) assert.deepEqual(warn(i), quiet);
	assert.deepEqual(run(ok(3)), quiet, "a normal sample starts it again");
	for (let i = 4; i < 7; i++) assert.deepEqual(warn(i), quiet);
	assert.match(warn(7).held.fail, /short for over 30 min; biggest: pid 7 node/);
	for (let i = 8; i < 7 + R.MEMORY_SAMPLES; i++) assert.deepEqual(run(ok(i)).held, { skip: true }, "recovering: not over yet, and no news");
	assert.deepEqual(run(ok(7 + R.MEMORY_SAMPLES)), quiet);
});
test("memory: a process or swap that grows fast is no alert of its own; it is named as the likely cause", () => {
	const run = mem(), big = { procs: [{ pid: 42, rss: 5 * GB, comm: "git" }], swapUsed: 14 * GB };
	assert.deepEqual(run(ok(0, { procs: [{ pid: 42, rss: GB, comm: "git" }] })), quiet);
	assert.deepEqual(run(ok(1, big)), quiet);
	const again = mem(); again(ok(0, { procs: [{ pid: 42, rss: GB, comm: "git" }] }));
	assert.match(again(ok(1, { ...big, pressure: 4 })).critical.fail, /pid 42 git at 5\.0 GB, \+4\.0 GB in ~10 min, swap grew \+5\.0 GB/);
});
test("ps output is parsed", () => assert.deepEqual(R.parsePs("  1  2048 /sbin/launchd\n 42 10 git grep\n"), [{ pid: 1, rss: 2048 * 1024, comm: "launchd" }, { pid: 42, rss: 10240, comm: "git grep" }]));
test("swapusage text is parsed", () => assert.deepEqual(R.parseSwap("vm.swapusage: total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted)"), { used: 1024.5 * 1024 ** 2, total: 2 * GB }));
test("disk: alerts below the minimum with free GB and hints; closes only above minimum + margin", async () => {
	let alerting = false, free = MIN_FREE - GB;
	const run = async () => { const r = await R.checkDisk({ freeBytes: () => free, hints: () => ["~/.phi/releases 9.0 GB"], swapBytes: () => 8 * GB, alerting: () => alerting, save: a => { alerting = a; } }); return r; };
	assert.match((await run()).fail, /14\.0 GB free.*~\/\.phi\/releases 9\.0 GB.*swap files take 8\.0 GB/);
	free = MIN_FREE + MARGIN / 2;
	assert.ok((await run()).fail); // inside the margin: still open
	free = MIN_FREE + MARGIN;
	assert.deepEqual(await run(), {});
	free = MIN_FREE + MARGIN / 2;
	assert.deepEqual(await run(), {}); // closed: inside the margin does not reopen
});
test("the runner lists memory and disk", () => assert.ok(["memory", "memory-critical", "disk"].every(id => CHECKS.some(c => c.id === id))));
