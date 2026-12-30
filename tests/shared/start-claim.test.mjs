// The start claim (plugins/shared/start-claim.ts): one session is never started twice, and a claim never blocks for good.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CLAIM_MS, claimPath, claimStart, dropClaim, endClaim, startOnce } from "../../plugins/shared/start-claim.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "start-claim-"));
const old = (path, ms) => { const t = (Date.now() - ms) / 1000; utimesSync(path, t, t); };

test("the first one starts; the next one does not, until the start failed or the claim is too old", () => {
	const dir = fresh(), path = claimPath("s-1", dir);
	assert.deepEqual([claimStart("s-1", dir), claimStart("s-1", dir), claimStart("s-2", dir)], [true, false, true]);
	assert.equal(statSync(join(dir, "run")).mode & 0o777, 0o700);
	dropClaim("s-1", dir);
	assert.equal(claimStart("s-1", dir), true);
	old(path, CLAIM_MS - 5000); assert.equal(claimStart("s-1", dir), false);
	old(path, CLAIM_MS + 5000); assert.deepEqual([claimStart("s-1", dir), claimStart("s-1", dir)], [true, false]);
	assert.equal(existsSync(`${path}.take`), false);
});

test("an old claim that someone takes over is left to them; a take-over that crashed is not in the way", () => {
	const dir = fresh(), path = claimPath("s", dir), take = `${path}.take`;
	claimStart("s", dir); old(path, CLAIM_MS + 5000); writeFileSync(take, "");
	assert.equal(claimStart("s", dir), false);
	old(take, 11_000);
	assert.equal(claimStart("s", dir), true);
});

test("the end of a session deletes its own claim: not on reload, and not the claim of the next starter", () => {
	const dir = fresh(), path = claimPath("s", dir), born = Date.now();
	claimStart("s", dir); old(path, 5000);
	endClaim("s", "reload", dir, born); assert.equal(existsSync(path), true);
	endClaim("s", "quit", dir, born); assert.equal(existsSync(path), false);
	claimStart("s", dir);
	endClaim("s", "quit", dir, born - 5000); assert.equal(existsSync(path), true);
	assert.doesNotThrow(() => endClaim("none", "quit", dir));
});

test("a file path is not a session id", () => { assert.throws(() => claimPath("../x.jsonl", fresh()), /Not a session id/); });

test("many processes at once: exactly one starts, for a new claim and for an old one", async () => {
	const dir = fresh(), code = `import { claimStart } from ${JSON.stringify(new URL("../../plugins/shared/start-claim.ts", import.meta.url).href)};
		while (Date.now() < Number(process.argv[2])); process.stdout.write(String(claimStart("s", process.argv[1])));`;
	const race = () => { const at = String(Date.now() + 1500); return Promise.all(Array.from({ length: 8 }, () => new Promise((ok, bad) =>
		execFile(process.execPath, ["--input-type=module", "-e", code, dir, at], (e, out) => e ? bad(e) : ok(out))))); };
	assert.equal((await race()).filter(x => x === "true").length, 1);
	old(claimPath("s", dir), CLAIM_MS + 5000);
	assert.equal((await race()).filter(x => x === "true").length, 1);
});

test("startOnce: one start of several at once; the others are told no, which is no error", async () => {
	const dir = fresh(); let starts = 0;
	const go = () => startOnce("s", async () => { starts++; await new Promise(r => setTimeout(r, 20)); }, { dir });
	assert.deepEqual((await Promise.all([go(), go(), go()])).sort(), [false, false, true]);
	assert.equal(starts, 1);
	assert.equal(await go(), false, "the claim stays after the start: the session is still coming up");
});

test("startOnce: a failed start frees the claim; a session found running is not started and frees it too", async () => {
	const dir = fresh(); let starts = 0;
	await assert.rejects(startOnce("s", async () => { throw new Error("no tmux"); }, { dir }), /no tmux/);
	await assert.rejects(startOnce("s", async () => { starts++; }, { dir, running: async () => true }), /already running/);
	assert.equal(starts, 0);
	assert.equal(await startOnce("s", async () => { starts++; }, { dir, running: async () => false }), true);
	assert.equal(starts, 1);
});
