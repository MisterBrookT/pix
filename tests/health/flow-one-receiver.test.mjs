// @area health @speed commit
// brook 2027-01-01 (yes to all four points of the Health plan): every Health alert goes to one session, which judges and hands on; its
// name, all limits and on/off are in config/health.json; less noise; the page shows what happened and the rules.
// Rule for a new receiver: no open alert is sent twice and none loses its "fixed" note; without a good file the lead is told, never nobody.
import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "one-receiver-")), root = process.env.PHI_CHAT_DIR = join(home, "chat");
mkdirSync(join(home, "config"));
const { deliverAlert, holdersOf } = await import("../../plugins/chat/alert.ts");
const { tell, over, quietRows } = await import("../../plugins/health/tell.ts");
const { applyResults } = await import("../../plugins/health/runner.ts");
const { readSettings, limitsOf, RULES } = await import("../../plugins/health/settings.ts");
const { alertsData, alertsProblem, messagesSince } = await import("../../plugins/health/alerts.ts");
const { kvSet, writable } = await import("../../plugins/shared/phidb.ts");
const put = (name, v) => writeFileSync(join(home, "config", `${name}.json`), typeof v === "string" ? v : JSON.stringify(v));
const peer = (name, x = {}) => { mkdirSync(join(root, name, "inbox"), { recursive: true }); writeFileSync(join(root, name, "me.json"), JSON.stringify({ name, cwd: `/w/${name}`, pid: process.pid, session: `s-${name}`, at: 1, ...x })); };
const inbox = name => readdirSync(join(root, name, "inbox")).sort().map(f => JSON.parse(readFileSync(join(root, name, "inbox", f), "utf8")).text);
const starts = [], launch = async (cwd, session) => { starts.push(session); }, T = Date.now();
test.beforeEach(() => {
	rmSync(root, { recursive: true, force: true }); starts.length = 0;
	for (const k of ["alert-sent", "alert-sent-at", "alert-sent-run"]) kvSet(k, {}); kvSet("health-quiet", []);
	for (const at of ["main", "own"]) try { writable().exec(`DELETE FROM ${at}.kv WHERE key LIKE 'alert-claim:%'`); } catch { /* one file only */ } // each test is a new day
	for (const n of ["main", "boss", "old"]) peer(n);
	put("owners", { lead: "main", checks: { disk: "old" } }); put("health", { receiver: "boss" });
});
const say = (key, text, x = {}) => tell({ key, text, ...x }, { launch, ...(x.now ? { now: x.now } : {}) });

test("a new alert goes to the receiver alone, with a hint whose it probably is", async () => {
	assert.deepEqual(await say("config", "bad", { likely: "old" }), { status: "sent", to: "boss" });
	assert.deepEqual([inbox("old"), inbox("main")], [[], []]);
	assert.match(inbox("boss")[0], /^Alert \(config\), yours to handle: bad\nProbably for old\. To hand it on, start your message with: Alert \(config\)\nFix it or check it\.$/);
	assert.equal((await say("config", "bad", { likely: "main" })).status, "unchanged", "another hint is no news");
});

test("an alert an older version sent stays with its session: not sent again, and fixed is said there, not to the receiver", async () => {
	await deliverAlert({ to: "old", from: "health", key: "config", text: "bad" }, { launch, now: T });
	assert.deepEqual(await say("config", "bad", { now: T + 60_000 }), { status: "unchanged", to: "old" });
	assert.deepEqual(inbox("boss"), []);
	assert.equal((await tell({ key: "config", fixed: true }, { launch })).status, "fixed");
	assert.match(inbox("old").at(-1), /^Alert fixed \(config\)/); assert.deepEqual(inbox("boss"), []);
	assert.equal((await tell({ key: "config", fixed: true }, { launch })).status, "not_open");
});

test("its text changes: the receiver gets it, and both hear that it is fixed", async () => {
	await deliverAlert({ to: "old", from: "health", key: "config", text: "bad" }, { launch });
	assert.deepEqual(await say("config", "worse"), { status: "sent", to: "boss" });
	await tell({ key: "config", fixed: true }, { launch });
	assert.deepEqual([inbox("old").length, inbox("boss").length], [2, 2]); assert.deepEqual(holdersOf("config"), []);
});

test("daily: told to the old session today, so the receiver hears it tomorrow at the earliest; the same night's run is not told twice", async () => {
	await deliverAlert({ to: "old", from: "health", key: "disk", text: "14 GB", daily: true }, { launch, now: T });
	assert.equal((await say("disk", "13 GB", { daily: true, now: T + 3_600_000 })).status, "unchanged");
	assert.deepEqual(await say("disk", "12 GB", { daily: true, now: T + 86_400_001 }), { status: "sent", to: "boss" });
	await deliverAlert({ to: "old", from: "health", key: "nightly", text: "red", run: "n1" }, { launch });
	assert.equal((await say("nightly", "red", { run: "n1" })).status, "unchanged");
	assert.deepEqual(await say("nightly", "red", { run: "n2" }), { status: "sent", to: "boss" });
});

test("two processes at once: one message", async () => {
	const all = await Promise.all([say("config", "bad"), say("config", "bad"), say("config", "bad")]);
	assert.deepEqual(all.map(r => r.status).sort(), ["sent", "unchanged", "unchanged"]); assert.equal(inbox("boss").length, 1);
});

test("back to the older version: it knows what the receiver was told", async () => {
	await say("config", "bad");
	assert.equal((await deliverAlert({ to: "boss", from: "health", key: "config", text: "bad" }, { launch })).status, "unchanged");
	assert.equal((await deliverAlert({ to: "boss", from: "health", key: "config", fixed: true }, { launch })).status, "fixed");
});

test("tools 2027-01-01: a sleeping receiver is woken and gets the alert once", async () => {
	peer("boss", { pid: 0, status: "gone" });
	assert.equal((await say("config", "bad")).to, "boss");
	assert.equal((await say("config", "bad")).status, "unchanged");
	assert.deepEqual([starts, inbox("boss").length], [["s-boss"], 1]);
});

test("no file, a broken one, an unknown receiver: the lead is told and the page says why; with no list either it throws and is tried again", async () => {
	for (const [v, why] of [["{", /health\.json: /], [{}, /receiver is missing/],
		[{ receiver: "boss", rules: { disk: { belowGB: 20 } } }, /belowGB must not be above clearGB/], [{ receiver: "nobody-here" }, /no session named nobody-here/]]) {
		put("health", v); const key = `config:${why}`;
		assert.equal((await say(key, "bad")).to, "main", String(why)); assert.match(alertsProblem(), why); assert.match(alertsProblem(), /go to main$/);
	}
	rmSync(join(home, "config/health.json")); assert.match(alertsProblem(), /health\.json is missing; health alerts go to main/);
	rmSync(join(home, "config/owners.json"));
	await assert.rejects(say("data-home", "x"), /owners\.json is missing/); assert.match(alertsProblem(), /go to nobody/); assert.deepEqual(holdersOf("data-home"), []);
	put("health", { receiver: "boss" }); assert.equal((await say("data-home", "x")).to, "boss", "a good health.json needs no list"); assert.equal(alertsProblem(), undefined);
});

// tools 2027-01-02: an unknown name took the receiver and every limit away with it.
test("names this version does not know are said on the page; the rest of the file counts", async () => {
	put("health", { receiver: "boss", reciever: "x", rules: { dsk: {}, disk: { belowGb: 3, belowGB: 10 } } });
	assert.equal((await say("config", "bad")).to, "boss"); assert.equal(limitsOf("disk").belowGB, 10);
	assert.equal(alertsProblem(), "health.json: reciever is no setting, rules.dsk is no rule, rules.disk.belowGb is no limit of it; the rest counts"); assert.equal(alertsData().problem, alertsProblem());
	put("health", { receiver: "boss" }); put("health.aside", [{ path: ["server"], value: "http://x" }]); assert.match(alertsProblem(), /^health\.json: server was set aside/);
	rmSync(join(home, "config/health.aside.json")); assert.equal(alertsProblem(), undefined);
});

test("limits and switches come from the file; a rule that is off is only on the page, and one that was told still gets its fixed note", async () => {
	assert.equal(readSettings().rules["old-versions"].on, false, "brook: old versions only on the page");
	await say("disk", "low"); put("health", { receiver: "boss", rules: { disk: { on: false, belowGB: 10 } } });
	assert.deepEqual([limitsOf("disk"), limitsOf("memory")], [{ belowGB: 10, clearGB: 17 }, { minutes: 30 }]);
	assert.equal((await tell({ key: "disk", fixed: true }, { launch })).status, "fixed");
	assert.deepEqual(await say("disk", "lower"), { status: "page" }); await say("disk", "lower");
	assert.equal(quietRows().filter(r => !r.over).length, 1);
	const d = alertsData(); assert.deepEqual(d.happened.filter(h => h.state === "open").map(h => [h.key, h.to]), [["disk", ""]]);
	await tell({ key: "disk", fixed: true }, { launch }); assert.deepEqual(alertsData().happened.map(h => h.state), ["fixed", "fixed"]);
	put("health", { receiver: "boss", send: false }); assert.deepEqual(await say("config", "x"), { status: "page" }); assert.match(alertsProblem(), /switched off/);
	assert.ok(alertsData().rules.every(r => !r.on));
});

test("the page: one row per time, whom it went to, handed on only when a message of the receiver says so, and times per rule", async () => {
	await say("config", "bad"); await say("config", "worse"); await say("data-home", "x");
	const { send } = await import("../../plugins/chat/chat.ts");
	send("boss", "old", "please look at the config"); assert.equal(alertsData().happened.find(h => h.key === "config").handed, undefined, "a guess is not shown");
	send("boss", "old", "Alert (config): yours please");
	await deliverAlert({ to: "main", from: "robot", key: "gpu:1", text: "idle" }, { launch }); await deliverAlert({ to: "main", from: "health", key: "issue:o/r#1", text: "yours" }, { launch });
	const d = alertsData(), c = d.happened.find(h => h.key === "config");
	assert.deepEqual([c.to, c.text, c.state, c.handed.to], ["boss", "worse", "open", "old"]);
	assert.equal(d.happened.find(h => h.key === "data-home").handed, undefined);
	assert.deepEqual([d.happened.length, d.others.map(h => h.key), d.receiver], [2, ["gpu:1"], "boss"]);
	assert.equal(d.rules.find(r => r.id === "config").times, 1); assert.equal(d.rules.length, RULES.length);
	assert.match(d.rules.find(r => r.id === "disk").text, /Less than 15 GB/);
});

test("a stuck pull request that is green or merged ends without a message", async () => {
	kvSet("build-scan", { "o/app#7": { state: "sha:red:test", since: 1, sent: true } });
	await say("build:o/app#7:red", "red", { run: "r1" }); assert.equal(alertsData().happened[0].state, "open");
	kvSet("build-scan", {}); over("build:o/app#7:red");
	const [row] = alertsData().happened; assert.equal(row.state, "fixed"); assert.ok(row.over); assert.equal(inbox("boss").length, 1); assert.deepEqual(holdersOf("build:o/app#7:red"), []);
});

const H = 3_600_000, run = (id, fail, now) => applyResults([{ id, ...(fail ? { fail } : {}) }], a => tell(a, { launch, now }));
test("tools 2027-01-01: critical memory is told once per time it happens: moving numbers are no news, a new time after fixed is, the same words or not", async () => {
	await run("memory-critical", "critical, node at 5 GB", T); await run("memory-critical", "critical, node at 6 GB", T + H / 6); await run("memory-critical", "critical, node at 7 GB", T + 30 * H);
	assert.equal(inbox("boss").length, 1);
	await run("memory-critical", "", T + 31 * H); await run("memory-critical", "critical, node at 7 GB", T + 31.2 * H);
	assert.deepEqual(inbox("boss").map(x => x.slice(0, 14)), ["Alert (memory-", "Alert fixed (m", "Alert (memory-"]);
	await run("memory-critical", "", T + 31.4 * H); await run("memory-critical", "critical, node at 7 GB", T + 31.6 * H); assert.equal(inbox("boss").length, 5, "the same words within the hour");
	const both = await Promise.all([1, 2, 3].map(n => tell({ key: "memory-critical:x", text: `race ${n}`, once: true }, { launch }))); assert.equal(both.filter(r => r.status === "sent").length, 1);
});

test("tools 2027-01-01: what the daily rule holds back is on the page, open and then over; it is one row when it is told after all", async () => {
	await run("disk", "14 GB", T); assert.deepEqual(quietRows(), []); await run("disk", "", T + H);
	await run("disk", "13 GB", T + 2 * H); await run("disk", "12 GB", T + 2.2 * H); assert.equal(inbox("boss").length, 2, "nobody is told twice a day");
	const rows = () => alertsData(T + 5 * H).happened.map(h => [h.to, h.text, h.state]);
	assert.deepEqual(rows(), [["", "12 GB", "open"], ["boss", "14 GB", "fixed"]]);
	await run("disk", "", T + 3 * H); assert.deepEqual(rows()[0], ["", "12 GB", "fixed"]);
	const [row, ...more] = alertsData(T + 50 * H, { quiet: [{ key: "disk", at: T, text: "13 GB" }, { key: "disk", at: T + 26 * H, over: true }],
		msgs: [{ at: T + 24 * H, from: "health", to: "boss", text: "Alert (disk), yours to handle: 11 GB" }, { at: T + 26 * H, from: "health", to: "boss", text: "Alert fixed (disk): cleared." }] }).happened;
	assert.deepEqual([row.at, row.to, row.text, row.state, more.length], [T, "boss", "11 GB", "fixed", 0]);
});

test("tools 2027-01-01: 'recovering' is no reason: the row keeps the last real one", () => {
	const msg = (h, text) => ({ at: T + h * H, from: "health", to: "boss", text });
	const [row] = alertsData(T + 5 * H, { quiet: [], msgs: [msg(0, "Alert (memory), yours to handle: memory: short, node at 5 GB"), msg(1, "Alert (memory), yours to handle: memory: recovering"), msg(2, "Alert fixed (memory): cleared.")] }).happened;
	assert.deepEqual([row.text, row.state], ["memory: short, node at 5 GB", "fixed"]);
	const [only] = alertsData(T + 5 * H, { quiet: [], msgs: [msg(0, "Alert (memory), yours to handle: memory: recovering")] }).happened; assert.equal(only.text, "memory was short; the message did not say why", "2026-12-29: the daily rule had held back the real one");
});

test("the log is read from its end, however long it is", () => {
	const file = join(home, "long.md"), at = ms => new Date(ms).toLocaleString("sv-SE"), msg = (ms, t) => `\n### ${at(ms)}, a → b\n\n${t}\n`;
	writeFileSync(file, msg(T - 9 * 86_400_000, "old")); appendFileSync(file, msg(T - 86_400_000, `é${"x".repeat(3 << 20)}`)); appendFileSync(file, msg(T, "new"));
	assert.deepEqual(messagesSince(T - 7 * 86_400_000, file).map(m => m.text.length > 9 ? "long" : m.text), ["long", "new"]); assert.deepEqual(messagesSince(0, join(home, "none")), []);
});
