// @area models @speed commit
// tools 2026-12-28: "brook approved Phi-owned Accounts across harnesses". phi draws the rows and runs the sign-ins; pix tells it what it
// knows with two commands (ACCOUNTS-INTERFACE.md): `facts`, data without page words, and `check`, the one real call after a sign-in.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { seed } from "../helpers/phi-state.mjs";
import { login, scratch } from "./accounts-scratch.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.now(), iso = ms => new Date(now + ms).toISOString();
const claude = (s, id, o = {}, more = {}) => { const text = login({ refreshTokenExpiresAt: now + 20 * DAY, ...o }), a = s.claude(id, text); writeFileSync(join(a.configDir, ".credentials.json"), text); return { ...a, ...more }; };
const reading = (five, week) => ({ left: Math.min(five, week), fiveHourLeft: five, sevenDayLeft: week, fiveHourResetsAt: iso(2 * HOUR), sevenDayResetsAt: iso(3 * DAY), checkedAt: now - 60_000 });
const config = s => readFileSync(join(s.home, "config.json"), "utf8");

test("facts: one state per account, numbers and times, no page words; reading them changes nothing", t => {
	const s = scratch(t);
	s.save([claude(s, "good"), claude(s, "empty"), claude(s, "out", { refreshTokenExpiresAt: now - DAY }), claude(s, "wrong", {}, { email: "me@example.com" }), claude(s, "off", {}, { disabled: true }), { ...s.codex, dir: join(s.root, ".codex") }]);
	seed(s.home, "accounts-usage", { good: reading(80, 44), empty: reading(100, 0), out: reading(70, 70) });
	const before = config(s), r = s.run("facts"), f = r.body.accounts;
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(Object.fromEntries(Object.entries(f).map(([id, x]) => [id, [x.provider, x.state]])), { good: ["claude", "ok"], empty: ["claude", "ok"], out: ["claude", "signedOut"], wrong: ["claude", "wrongEmail"], cx: ["codex", "signedOut"], "google-agy": ["google", "unknown"] });
	assert.deepEqual(f.good, { provider: "claude", state: "ok", left: 44, windows: [{ name: "5h", left: 80, resetsAt: now + 2 * HOUR }, { name: "week", left: 44, resetsAt: now + 3 * DAY }], readAt: now - 60_000, email: "good@example.com", endsAt: now + 20 * DAY });
	assert.deepEqual([f.empty.used, f.empty.left, f.empty.backAt], [true, 0, now + 3 * DAY]);
	assert.deepEqual([f.wrong.email, f.wrong.signedInAs], ["me@example.com", "wrong@example.com"]);
	assert.deepEqual([f.out.windows, f.out.left], [[], undefined], "no numbers for a login that is out");
	assert.equal(config(s), before);
	assert.deepEqual(s.started().filter(l => !l.startsWith("security ")), []);
});

test("facts and check refuse a bad list or a wrong call, and say why", t => {
	const s = scratch(t); s.save([]);
	for (const args of [["facts", "x"], ["check"], ["check", "--id"], ["check", "--id", "nobody"]]) { const r = s.run(...args); assert.equal(r.code, 2, args.join(" ")); assert.deepEqual(Object.keys(r.body), ["error"]); }
	writeFileSync(join(s.home, "config.json"), "{ not json");
	const r = s.run("facts"); assert.equal(r.code, 2); assert.match(r.body.error, /not valid JSON/);
});

test("check: one real call; a pass clears an older refusal, a failure says why, and the list is not touched", async t => {
	const s = scratch(t), a = claude(s, "work"); s.save([a]);
	seed(s.home, "account-poll", { work: { at: now - HOUR, error: "HTTP 401" } });
	assert.equal(s.run("facts").body.accounts.work.state, "signedOut", "the poll was refused before");
	let status = 401, calls = 0;
	const server = http.createServer((_req, res) => { calls++; res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ five_hour: { utilization: 10, resets_at: iso(HOUR) }, seven_day: { utilization: 20, resets_at: iso(DAY) } })); });
	await new Promise(r => server.listen(0, "127.0.0.1", r)); t.after(() => server.close());
	const env = { ...process.env, HOME: s.root, PHI_HOME: s.home, PHI_AGY: "", PHI_HELM_SESSIONS: join(s.root, "helm"), PATH: `${join(s.root, "bin")}:${process.env.PATH}`, PHI_ACCOUNTKIT_USAGE_URL: `http://127.0.0.1:${server.address().port}/` };
	for (const k of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"]) delete env[k];
	const check = () => new Promise(done => { const c = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/accounts.mjs", import.meta.url)), "check", "--id", "work"], { env }); let out = ""; c.stdout.on("data", d => { out += d; }); c.on("exit", code => done({ code, text: out, body: JSON.parse(out) })); });
	const before = config(s);
	let r = await check(); assert.deepEqual([r.code, r.body], [0, { ok: false, reason: "HTTP 401", signedInAs: "work@example.com" }]);
	status = 200; r = await check(); assert.deepEqual([r.code, r.body], [0, { ok: true, signedInAs: "work@example.com" }]); assert.equal(calls, 2);
	const f = s.run("facts").body.accounts.work; assert.deepEqual([f.state, f.left], ["ok", 80]); assert.equal(config(s), before, "phi writes the email, not this");
	assert.doesNotMatch(r.text, /sk-ant/);
});

test("no account may take the id of phi's OpenCode Go login", t => {
	const s = scratch(t); s.save([]);
	assert.equal(s.run("add", "--provider", "claude", "--name", "OpenCode Go").body.added, "opencode-go-2");
	const cli = spawnSync(process.execPath, [fileURLToPath(new URL("../../plugins/account/accounts-cli.ts", import.meta.url)), "add", "opencode-go"], { encoding: "utf8", env: { ...process.env, HOME: s.root, PHI_HOME: s.home } });
	assert.notEqual(cli.status, 0); assert.match(cli.stderr, /taken/);
});
