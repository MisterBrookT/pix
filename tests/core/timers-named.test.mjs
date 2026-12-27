// @area tools @speed commit
// brook 11-10 (phi arch step 2, "make this whole thing easy to manage"): every interval in a plugin is cleared and its period has a
// name with a reason. It reads every plugin file, so it always runs (SMOKE): 2026-12-27, #187 merged green with an unnamed period.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

test("non-remote plugins clear every setInterval and name its period", () => {
	const root = new URL("../..", import.meta.url).pathname;
	const files = execFileSync("git", ["ls-files", "plugins/**/*.ts"], { cwd: root, encoding: "utf8" }).trim().split("\n").filter(f => !f.startsWith("plugins/remote/"));
	const bad = [];
	for (const f of files) {
		const s = readFileSync(root + f, "utf8");
		const sets = (s.match(/(?<![.\w])setInterval\(/g) ?? []).length, clears = (s.match(/clearInterval\(|stopSingle\(/g) ?? []).length;
		for (const m of s.matchAll(/(?<![.\w])(?:setInterval|singleInterval)\(.*,\s*(?:[\w.]+ \?\? )?(\d[\d_*\s]*)\)/g)) bad.push(`${f}: setInterval every ${m[1].trim()} ms (name it: const X_MS = ...; // why)`);
		if (sets > clears) bad.push(`${f}: ${sets} setInterval, ${clears} clears (use singleInterval or clear it on session_shutdown/dispose)`);
	}
	assert.deepEqual(bad, []);
});
