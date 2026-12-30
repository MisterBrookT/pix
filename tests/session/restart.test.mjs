// @area tools @speed commit
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { testTmux } from "../helpers/tmux-socket.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "phi-restart-")));
for (const k of ["HOME", "PHI_HOME", "PI_CODING_AGENT_DIR", "PHI_CHAT_DIR"]) { process.env[k] = join(root, k.toLowerCase()); mkdirSync(process.env[k]); }
const { restart } = await import("../../plugins/session/restart.ts");
process.env.PATH = `${root}:${process.env.PATH}`;
process.env.SHELL = "/bin/sh";
const { socket, tmux } = testTmux(test); // stops the server when the file is done
const available = spawnSync("tmux", ["-V"]).status === 0;
test.after(() => { rmSync(root, { recursive: true, force: true }); });
// Only the fake Pi can register a new PID. Never use the workstation's server, agent directory or Pi executable.
writeFileSync(join(root, "pi"), `#!/usr/bin/env node
const fs = require('node:fs');
const session = process.argv[process.argv.indexOf('--session')+1];
const header = session.endsWith('.jsonl') ? JSON.parse(fs.readFileSync(session, 'utf8').split('\\n')[0]) : { id: session };
const name = header.id.slice(3);
const data = {session:header.id, name, pid:process.pid, cwd:process.cwd(), status:'idle', envRole:process.env.PHI_AGENT, envParent:process.env.PI_SESSION_ID};
fs.writeFileSync(process.env.PHI_CHAT_DIR+'/'+name+'/me.json',JSON.stringify(data));
setInterval(()=>{},60000);
`, { mode: 0o755 });
const cwd = join(root, "work"); mkdirSync(cwd);
const realCwd = join(root, "real-work"); mkdirSync(realCwd);
const symlinkCwd = join(root, "link-work"); execFileSync("ln", ["-s", realCwd, symlinkCwd]);
const caller = "caller";
const pane = () => tmux("display-message", "-p", "-t", "unrelated:0", "#{session_id} #{window_id} #{pane_id}");
const timeoutMs = 5000;

test("restart resumes by saved file path when header cwd is a symlink", { skip: !available }, async () => {
	// The fake Pi reads the file path, avoiding Pi's fork prompt when the header cwd is a symlink.
	const name = "target", id = `id-${name}`, dir = join(process.env.PHI_CHAT_DIR, name);
	mkdirSync(dir);
	const file = join(dir, "me.json"), peer = () => JSON.parse(readFileSync(file, "utf8"));
	const identity = { role: "meta", parent: "lead" };
	const sessions = join(process.env.PI_CODING_AGENT_DIR, "sessions", "project");
	mkdirSync(sessions, { recursive: true });
	process.env.PI_CODING_AGENT_SESSION_DIR = join(sessions, "..");
	const role = value => ({ type: "custom", customType: "phi-agent", data: { role: value } });
	const sessionPath = join(sessions, `date_${id}.jsonl`);
	writeFileSync(sessionPath, [{ type: "session", id, cwd }, role("desk"), role("meta")].map(e => JSON.stringify(e)).join("\n"));
	const opts = { socket, timeoutMs, saved: async () => ({ ...identity, file: sessionPath, cwd }) };
	tmux("new-session", "-d", "-s", "unrelated", "-c", cwd, "-e", "PHI_AGENT=desk", "node", join(root, "pi"), "--session", id);
	const original = pane();
	for (let i = 0; i < 100; i++) { try { if (peer().pid) break; } catch { await delay(50); } }
	const old = peer().pid;
	await assert.rejects(restart(name, id, true, opts), /own session/);
	const board = more => writeFileSync(file, JSON.stringify({ ...peer(), ...more }));
	// Busy without a word on why (a turn, a job that would end, an older pix) refuses, also when a job of its own goes on.
	board({ status: "busy" }); await assert.rejects(restart(name, caller, false, opts), /mid-turn or a job/);
	board({ restartable: false }); await assert.rejects(restart(name, caller, false, opts), /mid-turn or a job/);
	const helper = join(process.env.PHI_CHAT_DIR, "w1"); mkdirSync(helper);
	writeFileSync(join(helper, "me.json"), JSON.stringify({ name: "w1", session: "id-w1", parent: id, pid: process.pid, status: "busy" }));
	board({ status: "idle" }); await assert.rejects(restart(name, caller, false, opts), /workers: w1/);
	assert.equal(peer().pid, old);
	assert.match(await restart(name, caller, true, opts), /Forced: workers: w1/);
	rmSync(helper, { recursive: true });
	assert.equal(pane(), original);
	assert.notEqual(peer().pid, old);
	assert.equal(peer().envRole, "");
	assert.equal(peer().envParent, identity.parent);
	assert.equal(peer().session, id);
	// Only jobs that go on by themselves: the restart goes through, right after the last one (its start claim is no hurdle).
	board({ status: "busy", restartable: true });
	const beforeJob = peer().pid;
	assert.doesNotMatch(await restart(name, caller, false, opts), /Forced/);
	assert.notEqual(peer().pid, beforeJob);
	assert.equal(pane(), original);
	for (const [dead, status] of [["stopped", "gone"], ["asleep", "asleep"]]) {
	const deadDir = join(process.env.PHI_CHAT_DIR, dead);
	mkdirSync(deadDir);
	const deadFile = join(deadDir, "me.json");
	const deadSessionPath = join(sessions, `date_id-${dead}.jsonl`);
	writeFileSync(deadSessionPath, JSON.stringify({ type: "session", id: `id-${dead}`, cwd: symlinkCwd }));
	writeFileSync(deadFile, JSON.stringify({ name: dead, cwd: symlinkCwd, session: `id-${dead}`, pid: 0, status }));
	assert.match(await restart(dead, caller, false, { ...opts, saved: async () => ({ ...identity, file: deadSessionPath, cwd: symlinkCwd }) }), new RegExp(`Resumed ${dead}`));
	}
});

test("restart launches a replacement when the old pane disappears after exit", { skip: !available }, async () => {
	const name = "vanished", id = "id-vanished", dir = join(process.env.PHI_CHAT_DIR, name), file = join(dir, "me.json");
	mkdirSync(dir);
	const sessionPath = join(process.env.PI_CODING_AGENT_DIR, "sessions", "vanished.jsonl");
	mkdirSync(join(process.env.PI_CODING_AGENT_DIR, "sessions"), { recursive: true });
	writeFileSync(sessionPath, JSON.stringify({ type: "session", id, cwd }));
	writeFileSync(file, JSON.stringify({ name, cwd, session: id, pid: 0, status: "gone" }));
	const peer = () => JSON.parse(readFileSync(file, "utf8"));
	const out = await restart(name, caller, false, { socket, timeoutMs, saved: async () => ({ role: "meta", parent: "lead", file: sessionPath, cwd }) });
	assert.match(out, /Resumed vanished/);
	assert.equal(peer().session, id);
});

test("the host may take the restart: pix then stops and starts nothing itself", { skip: !available }, async () => {
	const name = "hosted", id = "id-hosted", dir = join(process.env.PHI_CHAT_DIR, name), file = join(dir, "me.json"), asked = [];
	mkdirSync(dir);
	const write = pid => writeFileSync(file, JSON.stringify({ name, cwd, session: id, pid, status: pid ? "idle" : "gone" })); write(0);
	const events = { emit(what, { answer, ...o }) { asked.push([what, o]); answer((async () => write(process.pid))()); } };
	assert.match(await restart(name, caller, false, { pi: { events }, socket, timeoutMs, saved: async () => ({ parent: "lead", file, cwd }) }), /Resumed hosted/);
	assert.deepEqual(asked, [["pix:session:restart", { id, cwd, name, parent: "lead", force: false, caller }]]);
});
