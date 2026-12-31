// @area 4u @speed commit
// @passes-on-base 2026-12-30: the tool's add gate is checked on the record the command reads; the release before has both
// 2026-12-16: "only brook puts items on his 4u list"; intake may still surface a person's ask.
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import register from "../../plugins/foryou/index.ts";
import { insertItem, openItems } from "../../plugins/foryou/db.ts";
import { applyRound } from "../../plugins/foryou/round.ts";

delete process.env.PI_SUBAGENT_CHILD; delete process.env.PI_SUBAGENT_DEPTH; // a test run inside a subagent
const scratch = () => mkdtempSync(join(tmpdir(), "4u-gate-"));
const text = "Add a reminder for Friday";

test("a source label alone cannot authorize a write", () => {
	const dir = scratch();
	assert.throws(() => insertItem({ title: text, source: "Feishu", sourceKey: "feishu:chat" }, dir), /4u add refused/);
	assert.deepEqual(openItems(dir), []);
});

// The record scripts/4u.mjs add and remember need (tests/foryou/flow-4u-command.test.mjs runs the command itself).
test("a run is open for the command only when direct input started it", async t => {
	const dir = scratch(), handlers = new Map(), events = new Map();
	const pi = { events: { on: (name, fn) => events.set(name, fn) }, on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]), registerShortcut() {}, registerMessageRenderer() {}, getSessionName: () => "learn" };
	register(pi, { dir });
	const ctx = { isIdle: () => true, sessionManager: { getSessionId: () => "s1" } };
	const fire = async (event, e) => { for (const fn of handlers.get(event) ?? []) await fn(e, ctx); };
	const open = () => existsSync(join(dir, "direct-runs", "s1", "run.json"));
	const run = async source => { await fire("input", { source, text }); await fire("before_agent_start", { messageType: "user", prompt: text }); return open(); };
	for (const source of [undefined, "extension", "chat", "background", "worker"]) assert.equal(await run(source), false, String(source));
	await fire("input", { source: "interactive", text });
	for (const customType of ["phi-chat", "phi-background-health", "phi-subagent"]) {
		await fire("before_agent_start", { messageType: "custom", message: { customType } });
		assert.equal(open(), false, customType);
	}
	for (const source of ["interactive", "rpc"]) {
		assert.equal(await run(source), true, source);
		await fire("agent_end", {});
		assert.equal(open(), false);
	}
	const phone = events.get("phi:brook-input");
	phone({ text: "A different prompt" });
	assert.equal(await run("extension"), false);
	phone({ text });
	assert.equal(await run("extension"), true);
	await fire("agent_end", {});
	assert.equal(await run("extension"), false, "the marker is consumed once");
	phone({ text });
	const clock = t.mock.method(Date, "now", () => Number.MAX_SAFE_INTEGER);
	assert.equal(await run("extension"), false, "an expired marker is ignored");
	clock.mock.restore();
	process.env.PI_SUBAGENT_CHILD = "1";
	try { assert.equal(await run("interactive"), false, "a subagent"); } finally { delete process.env.PI_SUBAGENT_CHILD; }
});

test("intake adds an ask backed by a fresh message, not a note or a self message", () => {
	const dir = scratch(), key = "feishu:chat", id = "ask";
	const message = { id, sender: "Parker", text: "Brook, can you send the deck?", time: "2026-12-16T10:00:00Z" };
	const batch = { source: "Feishu: Parker", sourceKey: key, fresh: [message], context: [] };
	const verdict = refs => ({ add: [{ title: "Send the deck", source_key: key, msg_ids: refs }], close: [], merge: [], update: [], lines: [{ op: "create", name: "Work", memory: "" }] });
	assert.equal(applyRound(verdict([]), [batch], 1, dir, "Brook").added, 0);
	assert.equal(applyRound(verdict([id]), [{ ...batch, fresh: [{ ...message, sender: "Brook" }] }], 2, dir, "Brook").added, 0);
	assert.equal(applyRound(verdict([id]), [{ ...batch, fresh: [], context: [message] }], 3, dir, "Brook").added, 0);
	assert.deepEqual(openItems(dir), []);
	assert.equal(applyRound(verdict([id]), [batch], 4, dir, "Brook").added, 1);
	assert.deepEqual(openItems(dir).map(i => i.title), ["Send the deck"]);
});
