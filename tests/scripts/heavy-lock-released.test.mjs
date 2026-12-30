// @area core @speed commit
// 2026-12-30, found while trying the move of slots/: a waiter saw the lock taken, it was released, the waiter called the missing file stale
// and removed it, and with it the lock of whoever had just taken it: 51 times two were inside in 9000 turns of 6 processes.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stale, tryLock } from "../../scripts/heavy-lock.mjs";

test("a lock that was just released is not stale: removing it could remove the next owner's", () => {
	const path = join(mkdtempSync(join(tmpdir(), "heavy-")), "test-heavy");
	assert.equal(stale(path), false);
	writeFileSync(path, JSON.stringify({ pid: process.pid })); assert.equal(stale(path), false);
	writeFileSync(path, JSON.stringify({ pid: 999999 })); assert.equal(stale(path), true);
});

test("while the folder's link leads to itself (own-data.mjs back) the lock is not taken, and no error; right after it is", () => {
	const dir = mkdtempSync(join(tmpdir(), "heavy-")), slots = join(dir, "slots"), path = join(slots, "test-heavy");
	symlinkSync(slots, slots); assert.equal(tryLock("x", { path }), false);
	rmSync(slots); assert.equal(tryLock("x", { path }), true);
});
