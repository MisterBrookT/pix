// @area update/health @speed commit
// 2026-12-27: a crashed Pi's file stayed, macOS gave its pid to another process, and health named the dead session as an old one.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dropStaleRunFiles, runFiles } from "../../plugins/shared/run-files.ts";

const MIN = 60_000, now = Date.now();
function folder(t) {
	const dir = mkdtempSync(join(tmpdir(), "run-files-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
	const put = (pid, record) => { const file = join(dir, `${pid}.json`); writeFileSync(file, typeof record === "string" ? record : JSON.stringify({ pid, ...record })); return file; };
	return { dir, put };
}
const pids = files => files.map(f => f.pid).sort((a, b) => a - b);

test("real processes: a reused pid and a dead one do not count, this one does", async t => {
	const { dir, put } = folder(t), child = spawn("sleep", ["30"]), dead = spawn("true"); t.after(() => child.kill());
	await new Promise(r => dead.once("exit", r));
	const own = put(process.pid, { root: "/r/1", loadedAt: now, oneShot: true }), reused = put(child.pid, { root: "/r/0", loadedAt: now - 24 * 60 * MIN }), gone = put(dead.pid, { root: "/r/0", loadedAt: now });
	assert.deepEqual(runFiles(dir), [{ pid: process.pid, file: own, record: { pid: process.pid, root: "/r/1", loadedAt: now, oneShot: true } }], "with every field");
	assert.ok(existsSync(reused) && existsSync(gone), "reading deletes nothing");
	assert.equal(dropStaleRunFiles(dir), 2);
	assert.deepEqual([own, reused, gone].map(f => existsSync(f)), [true, false, false]);
});

test("a session keeps its file through reloads, and a clock set back a little changes nothing", t => {
	const { dir, put } = folder(t), at = new Map([[11, now - 600 * MIN], [12, now + 0.5 * MIN], [13, now + 2 * MIN]]), p = { alive: () => true, starts: () => at };
	for (const pid of at.keys()) put(pid, { loadedAt: now });
	assert.deepEqual(pids(runFiles(dir, p)), [11, 12]);
});

test("when ps gives no answer the file counts, and stays", t => {
	const { dir, put } = folder(t), p = { alive: () => true, starts: () => new Map() }; put(11, { loadedAt: 1 });
	assert.deepEqual(pids(runFiles(dir, p)), [11]); assert.equal(dropStaleRunFiles(dir, p), 0);
});

test("a running process's file that is no JSON is reported; without loadedAt the file's own time counts", t => {
	const { dir, put } = folder(t), old = new Date(now - 60 * MIN), starts = () => new Map([[11, now - 90 * MIN], [12, now - 90 * MIN], [13, now - 5 * MIN]]);
	for (const [pid, record] of [[11, "{half"], [12, {}], [13, {}]]) utimesSync(put(pid, record), old, old);
	assert.deepEqual(runFiles(dir, { alive: () => true, starts }).map(f => [f.pid, f.record]), [[11, undefined], [12, { pid: 12 }]]);
});

test("a file that a new Pi writes meanwhile is not deleted; other files are left alone", t => {
	const { dir, put } = folder(t), other = join(dir, "registered.json"); writeFileSync(other, "{}"); put(11, { loadedAt: 1 });
	const starts = () => { put(11, { loadedAt: now }); return new Map([[11, now]]); };
	assert.equal(dropStaleRunFiles(dir, { alive: () => true, starts }), 0); assert.ok(existsSync(join(dir, "11.json")) && existsSync(other));
	assert.deepEqual(runFiles(join(dir, "none")), []);
});
