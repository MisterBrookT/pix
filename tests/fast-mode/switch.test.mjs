// @area agents @speed commit
// @passes-on-base 2027-01-02: the case from core/flow-tool-capability-integration, on the actions themselves; phi tests that /tool shows and runs a plugin's actions (phi core/tool.test.mjs)
// brook 11-10: /fast moved under /tool: on, off and status drive fast mode, keep the saved preference (phi.db kv "fast", a plain boolean), refuse
// providers without fast mode, and still warn when a selected model cannot use it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "@earendil-works/pi-coding-agent";
const home = process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-fast-"));
const { default: fastMode } = await import("../../plugins/fast-mode/index.ts");
const { isFastModeEnabled } = await import("../../plugins/shared/fast-mode.ts"), { kvGet } = await import("../../plugins/shared/phidb.ts");

test("on, off and status drive fast mode and its saved preference", async () => {
	const events = createEventBus(), on = {}, notes = [], commands = [];
	events.on("pix:services:query", part => Object.assign(part, { withSpecialistExposure: tool => tool })); // a host with a /tool panel
	fastMode({ events, on: (e, f) => { on[e] = f; }, registerCommand: n => commands.push(n), appendEntry() {} });
	assert.deepEqual(commands, [], "no /fast of its own: it is a row of /tool");
	const query = { capabilityId: "fast", actions: [] }; events.emit("pix:capability-actions:query", query);
	assert.deepEqual(query.actions.map(a => a.verb), ["on", "off", "status"]);
	const ctx = { model: { provider: "anthropic", api: "anthropic-messages", id: "claude-opus-4-8" }, ui: { notify: m => notes.push(m) } };
	const run = verb => query.actions.find(a => a.verb === verb).run(ctx), saved = () => kvGet("fast", undefined, home);
	await run("on"); assert.equal(isFastModeEnabled(), true); assert.equal(saved(), true); assert.match(notes.at(-1), /Fast mode is on \(Anthropic fast\)/);
	on.model_select({ model: { ...ctx.model, id: "claude-sonnet-5" } }, ctx); assert.match(notes.at(-1), /does not support Anthropic fast mode/);
	await run("off"); assert.equal(isFastModeEnabled(), false); assert.equal(saved(), false);
	await run("status"); assert.equal(notes.at(-1), "Fast mode is off (Anthropic fast)");
	ctx.model = { provider: "openrouter", api: "openai-completions", id: "x" };
	await run("on"); assert.equal(isFastModeEnabled(), false); assert.match(notes.at(-1), /unavailable for the current provider/);
});
