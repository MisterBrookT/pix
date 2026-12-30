// @area 4u @speed pr
// brook 2026-12-30: remove the `foryou` tool every session carries; what sessions need goes into scripts/4u.mjs. The rule of 12-16
// stays: "only brook puts items on his 4u list", so `add` and `remember` work only in a run he started himself.
import { CLI, fakeSession, folder, run4u } from "../helpers/fy-command.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { piSession, say } from "../helpers/pi-session.mjs";
import { getItem, openItems, saveMessages, startRound } from "../../plugins/foryou/db.ts";
import foryou from "../../plugins/foryou/index.ts";

const ADD = ["add", "--text", "Read later: Flyleaf"];
const refused = async (dir, s, why, env) => {
	for (const args of [ADD, ["remember", "--add", "x fact"]]) {
		const r = await s.run(args, env);
		assert.equal(r.code, 2, `${why}: ${args[0]}`); assert.match(r.err, /refused/, why);
	}
	assert.deepEqual(openItems(dir), [], why);
};

test("add, list, update, remove in a run brook started; the item keeps the session's name, refs and key", async () => {
	const dir = folder(), s = fakeSession(dir);
	await s.fire("session_start"); await s.typed();
	const id = /^Added (\w+)\.\n$/.exec((await s.run([...ADD, "--source-key", "feishu:k", "--ref", "m1", "--ref", "m2"])).out)[1], it = getItem(id, dir);
	assert.deepEqual([it.source, it.extra.by, it.source_key, it.refs], ["learn", "learn", "feishu:k", ["m1", "m2"]]);
	await s.fire("agent_end");
	assert.equal((await run4u(dir, ["list"])).out, `- ${id}  Read later: Flyleaf  (learn)\n`, "reading needs no direct run");
	assert.equal((await run4u(dir, ["update", id, "--text", "Flyleaf, by Friday"])).out, `Updated ${id}.\n`);
	assert.equal((await run4u(dir, ["remove", id, "--why", "read"])).out, `Removed ${id}.\n`);
	assert.equal(getItem(id, dir).closed_why, "read");
	assert.equal((await run4u(dir, ["list"])).out, "(empty)\n");
	assert.equal((await run4u(dir, ["remove", id])).code, 2);
});

test("refused: no session, an automated prompt, after the run, another session's id, a subagent", async () => {
	const dir = folder(), s = fakeSession(dir);
	await refused(dir, s, "no run yet");
	for (const source of ["extension", "chat", undefined]) { await s.start("please", source); await refused(dir, s, `input ${source}`); }
	await s.start("[4u: new messages]", "interactive"); await refused(dir, s, "4u's own prompt");
	await s.typed();
	await refused(dir, s, "no session id", { PI_SESSION_ID: "" });
	await refused(dir, s, "another session", { PI_SESSION_ID: "s2" });
	await refused(dir, s, "a path as id", { PI_SESSION_ID: "../direct-runs/s1" });
	await refused(dir, s, "subagent", { PI_SUBAGENT_CHILD: "1" });
	await refused(dir, s, "nested subagent", { PI_SUBAGENT_DEPTH: "1" });
	await s.start("please", "interactive", { messageType: "custom", message: { customType: "phi-chat" } }); await refused(dir, s, "a chat message started the run");
	for (const end of ["agent_end", "session_shutdown", "session_start"]) { await s.typed(); await s.fire(end); await refused(dir, s, `after ${end}`); }
	assert.deepEqual(readdirSync(join(dir, "direct-runs")), [], "nothing is left behind");
});

test("refused: a subagent's own session never opens a run", async () => {
	const dir = folder(), s = fakeSession(dir, "child");
	process.env.PI_SUBAGENT_CHILD = "1";
	try { await s.typed(); } finally { delete process.env.PI_SUBAGENT_CHILD; }
	await refused(dir, s, "child session");
});

test("refused: the record of a dead Pi, or of a live Pi this command does not run under", async () => {
	const dir = folder(), s = fakeSession(dir), at = join(dir, "direct-runs", "s1");
	mkdirSync(at, { recursive: true });
	const record = pid => writeFileSync(join(at, "run.json"), JSON.stringify({ id: "r", pid, at: new Date().toISOString(), name: "learn" }));
	const dead = spawnSync(process.execPath, ["-e", ""]).pid;
	record(dead); await refused(dir, s, "dead");
	record(1); await refused(dir, s, "launchd or init: alive, but not a Pi above the command");
	record(dead); await fakeSession(dir, "s9").fire("session_start");
	assert.ok(!existsSync(at), "the next session start clears a dead Pi's record");
});

test("a real Pi: its bash may add in a typed run, not in a run an extension message started", async t => {
	const dir = folder(), text = [], cmd = t => ({ content: [{ type: "toolCall", id: `c${text.length}`, name: "bash", arguments: { command: `PHI_PROACTIVE_DIR='${dir}' '${process.execPath}' '${CLI}' add --source pi --text '${t}' 2>&1` } }] });
	const h = await piSession(t, ({ context }) => {
		const last = context.messages.at(-1);
		if (last.role !== "toolResult") return cmd(text.length ? "from a program" : "from brook");
		text.push(last.content.map(c => c.text).join("")); return say("ok");
	}, { extensions: [pi => foryou(pi, { dir })] });
	await h.session.prompt("add it", { source: "interactive" });
	await h.session.prompt("add it", { source: "extension" });
	assert.match(text[0], /^Added/); assert.match(text[1], /4u add refused/);
	assert.deepEqual(openItems(dir).map(i => i.title), ["from brook"]);
});

test("messages: what 4u passed, by real time and in local time; --all, --find, --days, --limit; read only", async () => {
	const dir = folder(), at = h => new Date(Date.now() - h * 3_600_000), local = d => new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", " ");
	assert.equal((await run4u(dir, ["messages"])).code, 1, "no database: a failure, not an empty answer");
	assert.ok(!existsSync(join(dir, "foryou.db")), "reading makes no database");
	const m = (id, time, verdict, text, sender = "Parker") => ({ id, time, verdict, text, sender, source: "Feishu: Orion", sourceKey: "feishu:o" });
	saveMessages([m("1", local(at(3)), "pass", "three\nhours"), m("2", at(2).toISOString(), "pass", "two hours"), m("3", local(at(1)), "pass", "one hour", "Mia"),
		m("4", at(4).toISOString(), "drop", "noise"), m("5", local(at(24 * 9)), "pass", "nine days"), m("6", "", "pass", "no time")], startRound(dir), dir);
	const lines = async (...a) => (await run4u(dir, ["messages", ...a], { TZ: "Asia/Shanghai" })).out.trim().split("\n");
	const own = async (...a) => (await run4u(dir, ["messages", ...a])).out.trim().split("\n"), texts = l => l.map(x => x.split("  ").slice(3).join("  "));
	const all = await own();
	assert.deepEqual(texts(all), ["no time", "one hour", "two hours", "three hours"], "no time: its round's");
	assert.equal(all[1], `${local(at(1))}  Feishu: Orion  Mia  one hour`); assert.ok(all[2].startsWith(local(at(2))), "ISO is printed in local time");
	assert.deepEqual(texts(await own("--all")).at(-1), "(dropped) noise");
	assert.deepEqual(texts(await own("--days", "10")).at(-1), "nine days");
	assert.deepEqual(texts(await own("--find", "MIA")), ["one hour"]);
	assert.deepEqual(texts(await own("--limit", "2")), ["no time", "one hour"]);
	assert.deepEqual(await own("--find", "nothing here"), ["(none)"]);
	assert.ok((await lines()).some(l => l.startsWith(new Date(at(2).getTime() + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " "))), "the reader's own zone");
	for (const bad of [["--days", "x"], ["--limit", "1.5"], ["--limit"], ["--nope"], ["word"]]) assert.equal((await run4u(dir, ["messages", ...bad])).code, 2, bad.join(" "));
});

test("--help names every command and exits 0; an unknown command exits 2", async () => {
	const dir = folder(), h = await run4u(dir, ["--help"]);
	assert.equal(h.code, 0);
	for (const c of ["list", "add", "update", "remove", "messages", "remember", "resolve"]) assert.match(h.out, new RegExp(`^  ${c} `, "m"));
	assert.equal((await run4u(dir, ["add", "--help"])).out, h.out);
	assert.equal((await run4u(dir, [])).code, 2); assert.equal((await run4u(dir, ["toString"])).code, 2);
	assert.deepEqual(await run4u(dir, ["resolve", "--source"]), { code: 2, out: "", err: "--source needs a value\nUsage: 4u.mjs resolve --source <s> --key <k> [--why \"...\"]\n" }, "resolve is as it was");
});
