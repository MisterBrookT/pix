// @area foryou @speed commit
// PLAN step 5 (decouple): 4u reads what brook works on from the chat board and the chat files, not from phi's server.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as chat from "../../plugins/chat/chat.ts";
import { workSessions } from "../../plugins/foryou/work-sessions.ts";

test("each session on the board with its step and last line, newest first; a long chat file is read from its end", async () => {
	const root = process.env.PHI_CHAT_DIR = mkdtempSync(join(tmpdir(), "work-")), dir = join(root, "sessions"); mkdirSync(join(dir, "w"), { recursive: true });
	const add = (name, at, lines) => {
		mkdirSync(join(root, name)); writeFileSync(join(root, name, "me.json"), JSON.stringify({ name, cwd: `/w/${name}`, pid: process.pid, session: `id-${name}`, at, status: "idle", chosen: true }));
		if (lines) writeFileSync(join(dir, "w", `t_id-${name}.jsonl`), lines.map(l => JSON.stringify(l)).join("\n"));
	};
	const say = (role, more) => ({ type: "message", message: { role, ...more } }), now = Date.now();
	const plan = step => say("toolResult", { toolName: "update_plan", details: { plan: [{ step: "done one", status: "completed" }, { step, status: "in_progress" }] } });
	add("old", now - 5000);
	add("kaji", now, [plan("first"), say("assistant", { content: "x".repeat(600_000) }), plan("write the test"), say("assistant", { content: [{ type: "text", text: "Tests pass." }] }), say("assistant", { content: [{ type: "toolCall" }] })]);
	const got = await workSessions(dir);
	assert.deepEqual(got.map(s => [s.name, s.cwd, s.todo, s.preview]), [["kaji", "/w/kaji", "write the test", "Tests pass."], ["old", "/w/old", undefined, undefined]]);
	assert.ok(chat.board().length === 2);
});
