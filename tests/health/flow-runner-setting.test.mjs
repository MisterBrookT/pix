// @area health @speed commit
// The health runner (alerts to owning sessions, CPU and memory rows) hangs on pix's own setting, not on phi being there
// (APART-PLAN step 4). Off unless set, and the setting applies without a reload.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import health from "../../plugins/health/index.ts";
import { parseConfig } from "../../plugins/shared/config.ts";
import { settingsHome } from "../../plugins/shared/phi-home.ts";

test("knobs.healthRunner turns the runner on and off while the session runs", async t => {
	const file = join(settingsHome(), "config.json"), commands = {}, notes = [];
	t.after(() => rmSync(file, { force: true }));
	health({ on() {}, events: { on() {}, emit() {} }, registerCommand: (n, c) => { commands[n] = c; }, registerMessageRenderer() {}, sendMessage() {} });
	const said = async () => { await commands["health-runner"].handler("", { ui: { notify: m => notes.push(m) } }); return notes.at(-1); };
	assert.match(await said(), /^health runner: off\./);
	mkdirSync(settingsHome(), { recursive: true });
	writeFileSync(file, JSON.stringify({ knobs: { healthRunner: true } }));
	assert.equal(await said(), "health runner: on");
	writeFileSync(file, JSON.stringify({ knobs: { healthRunner: false } }));
	assert.match(await said(), /^health runner: off\./);
	assert.throws(() => parseConfig({ knobs: { healthRunner: "yes" } }), /healthRunner/);
});
