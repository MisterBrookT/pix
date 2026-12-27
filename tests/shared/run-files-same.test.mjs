// @area update/health @speed commit
// @passes-on-base 2026-12-27: it guards two files that are identical now (pix #181, phi d87c4843)
// phi agreed 2026-12-27: both repos read the run files with the same code, so a dead session cannot count as running in one of them.
// Red here: change the file in both repos on the same day. This test is in pix only, because phi's CI cannot see this repo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("pix's and phi's run-file readers are the same file", () => {
	assert.equal(read("../../plugins/shared/run-files.ts"), read("../../plugins/core/run-files.ts"), "tell the session `phi`, and change both");
});
