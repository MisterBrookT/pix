// @area chat @speed commit
// PLAN step 5 (decouple): pix wakes a sleeping session without phi's server. A real tmux and a stand-in for Pi: an outside alert
// and another starter at the same moment give one process, on the session's own file, and never beside the old process.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testTmux } from "../helpers/tmux-socket.mjs";
import * as chat from "../../plugins/chat/chat.ts";
import { startAsleep } from "../../plugins/chat/wake.ts";
import { dropClaim } from "../../plugins/shared/start-claim.ts";
import { PHI_TMUX } from "../../plugins/shared/tmux-server.ts";

const skip = spawnSync("tmux", ["-V"]).status !== 0 && "no tmux";
const root = mkdtempSync(join(tmpdir(), "wake-")), log = join(root, "starts"), work = join(root, "work"), id = "0aa-wake-1";
const sessions = join(process.env.PI_CODING_AGENT_DIR, "sessions", "w"), file = join(sessions, `2026_${id}.jsonl`);
for (const d of [work, sessions]) mkdirSync(d, { recursive: true });
writeFileSync(file, `${JSON.stringify({ type: "session", id, cwd: work })}\n`); writeFileSync(log, "");
writeFileSync(join(root, "pi"), `require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.cwd(), process.argv.slice(2), process.env.PI_SESSION_ID]) + "\\n"); setInterval(() => {}, 1e4);`, { mode: 0o755 });
process.env.PATH = `${root}:${process.env.PATH}`; process.env.SHELL = "/bin/sh";
const starts = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
const sleep = () => chat.join_({ name: "kaji", cwd: work, pid: process.pid, session: id, at: 0, status: "idle", doing: "" }, () => {}, root).close("asleep");
const until = async f => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail("too slow"); };

test("several starters at once: one process, on its own file and in its own folder; while it runs, nobody starts a second", { skip }, async t => {
	const { tmux } = testTmux(t, PHI_TMUX);
	tmux("start-server", ";", "set-option", "-g", "exit-empty", "off");
	sleep();
	assert.deepEqual(await Promise.all([1, 2, 3].map(() => startAsleep("kaji", root, Date.now()))), [true, true, true]);
	await until(() => starts().length);
	const [[cwd, args]] = starts();
	assert.ok(cwd.endsWith(work)); assert.deepEqual(args, ["--session", file]);
	assert.equal(await startAsleep("kaji", root, Date.now(), { endMs: 100 }), false, "its process is there: no second one");
	assert.equal(starts().length, 1);
	assert.equal(tmux("list-panes", "-a").split("\n").length, 1);
});

test("a closed session is started by its file too: with an id, Pi may stop at \"Fork this session?\"", { skip }, async t => {
	const { tmux } = testTmux(t, PHI_TMUX);
	tmux("start-server", ";", "set-option", "-g", "exit-empty", "off");
	writeFileSync(log, "");
	chat.join_({ name: "kaji", cwd: work, pid: process.pid, session: id, at: 0, status: "idle", doing: "" }, () => {}, root).close("gone");
	dropClaim(id); // the last test's start
	assert.equal(await startAsleep("kaji", root, Date.now()), true);
	await until(() => starts().length);
	assert.deepEqual(starts().map(s => s[1]), [["--session", file]]);
});
