// @area models @speed commit
// PLAN step 13, 2026-12-30: "If an old and a new session held different locks, both could renew the same login, which can sign the account
// out." A version from before the move locks in ~/.phi alone, one from after it in ~/.pix alone; this one holds both.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { withRenewalLock, withRenewalLocks } from "../../plugins/shared/renewal-lock.ts";

const wait = ms => new Promise(r => setTimeout(r, ms));
function login() {
	const dir = mkdtempSync(join(tmpdir(), "locks-")), a = join(dir, "phi.lock"), b = join(dir, "pix.lock"), s = { renewed: 0, now: 0, most: 0, fresh: false };
	const o = { busy: "busy", fresh: () => s.fresh, renew: async () => { s.now++; s.most = Math.max(s.most, s.now); await wait(150); s.renewed++; s.now--; s.fresh = true; } };
	return { dir, a, b, s, o };
}

for (const [who, pick] of [["an older version (only ~/.phi)", l => l.a], ["a later version (only ~/.pix)", l => l.b]])
	test(`${who} and this one at the same time renew once`, async () => {
		for (const first of [0, 1]) {
			const l = login(), runs = [() => withRenewalLock(pick(l), l.o), () => withRenewalLocks([l.a, l.b], l.o)];
			const one = runs[first](); await wait(20); await Promise.all([one, runs[1 - first]()]);
			assert.deepEqual([l.s.renewed, l.s.most], [1, 1]); assert.deepEqual(readdirSync(l.dir), [], "no lock left");
		}
	});

test("ten at once, older ones and this one: once, and nobody waits for ever", async () => {
	const l = login(); await Promise.all(Array.from({ length: 10 }, (_, i) => i % 2 ? withRenewalLocks([l.a, l.b], l.o) : withRenewalLock(l.a, l.o)));
	assert.deepEqual([l.s.renewed, l.s.most], [1, 1]); assert.deepEqual(readdirSync(l.dir), []);
});

test("a failed renewal frees both; a dead owner of either is taken over", async () => {
	const l = login(); await assert.rejects(withRenewalLocks([l.a, l.b], { ...l.o, renew: async () => { assert.ok(existsSync(l.a) && existsSync(l.b), "both held"); throw new Error("no"); } }), /no/);
	assert.deepEqual(readdirSync(l.dir), []);
	for (const path of [l.a, l.b]) { l.s.fresh = false; writeFileSync(path, "999999 dead"); await withRenewalLocks([l.a, l.b], l.o); }
	assert.equal(l.s.renewed, 2); assert.deepEqual(readdirSync(l.dir), []);
});
