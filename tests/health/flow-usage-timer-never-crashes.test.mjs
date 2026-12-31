// @area health @speed commit
// @passes-on-base 2027-01-01: the same checks without phi files (pix's own modules, unused imports gone); no plugin code changed
// brook 2026-12-10: "pi exiting due to uncaughtException: Error: database is locked at logAdd <- recordUsage
// (plugins/health/usage.ts) <- shared/stale.ts quiet() <- a setTimeout. A background timer in a plugin must never crash pi."
// The proc-usage tick runs on the shared interval (quietly): a write that fails becomes one health row, and the
// tick keeps running. Every raw setTimeout/setInterval in this repo's plugins wraps its callback with quietly() too
// (the base's ESLint rule).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
process.env.PHI_HOME = mkdtempSync("/tmp/phi-usage-timer-");
const { startUsage } = await import("../../plugins/health/usage-store.ts");
const { interval, stopInterval } = await import("../../plugins/shared/timers.ts");
const { quiet } = await import("../../plugins/shared/stale.ts");
const db = await import("../../plugins/shared/phidb.ts");
// A session with a host: it gives the timer its error reporter over the bus. This one reports the way pix does, as a health row.
const pi = { events: { emit: (name, bag) => { if (name === "pix:services:query") bag.reportCallbackError = e => quiet(() => { throw e; }); } } };

test("the proc-usage tick whose write throws 'database is locked' does not crash Pi", async t => {
	const crashes = []; const onCrash = e => crashes.push(e);
	process.on("uncaughtException", onCrash); t.after(() => process.off("uncaughtException", onCrash));
	let ticks = 0;
	startUsage(() => { ticks++; throw Object.assign(new Error("database is locked"), { code: "ERR_SQLITE_ERROR", errcode: 5 }); },
		(fn, ms) => interval("proc-usage-test", fn, 5 + 0 * ms, pi));
	for (let i = 0; i < 100 && ticks < 3; i++) await new Promise(r => setTimeout(r, 10));
	stopInterval("proc-usage-test");
	assert.ok(ticks >= 3, "the tick keeps running");
	assert.deepEqual(crashes.map(String), []);
	assert.equal(db.logRead("health").filter(r => /database is locked/.test(r.data.timerError ?? "")).length, 1);
});
