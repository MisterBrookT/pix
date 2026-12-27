// @area models @speed commit
// brook 2026-12-27 (accounts panel, "functional, simple, pretty"): what scripts/accounts.mjs gives phi's page: one plain state per
// account and one line per provider. Claude yinghao had been signed out for two days and nothing on screen said so.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { seed } from "../helpers/phi-state.mjs";
import { login, scratch } from "./accounts-scratch.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.now(), iso = ms => new Date(now + ms).toISOString();
/** A Claude account with its login in a file, the same on macOS and Linux. */
const claude = (s, id, o = {}, more = {}) => { const a = s.claude(id); writeFileSync(join(a.configDir, ".credentials.json"), login({ refreshTokenExpiresAt: now + 20 * DAY, ...o })); return { ...a, ...more }; };
const reading = (five, week, o = {}) => ({ left: Math.min(five, week), fiveHourLeft: five, sevenDayLeft: week, fiveHourResetsAt: iso(2 * HOUR), sevenDayResetsAt: iso(3 * DAY), checkedAt: now - 60_000, ...o });
const world = (t, list, usage) => { const s = scratch(t); s.save(list(s)); seed(s.home, "accounts-usage", usage); return s; };
const page = s => { const r = s.run("list"); assert.equal(r.code, 0, r.stderr); return { ...r.body, row: id => r.body.accounts.find(a => a.id === id), line: p => r.body.providers.find(l => l.provider === p) }; };
const said = r => [r.status, r.text, r.act];

test("each account says one thing in plain words, and only a login asks for brook", t => {
	const s = world(t, s => [claude(s, "good"), claude(s, "low"), claude(s, "empty"), claude(s, "out", { refreshTokenExpiresAt: now - DAY }), claude(s, "wrong", {}, { email: "me@example.com" }), claude(s, "fresh"), claude(s, "off", {}, { disabled: true })],
		{ good: reading(80, 44.4), low: reading(12, 60), empty: reading(100, 0), out: reading(70, 70), wrong: reading(70, 70) });
	const p = page(s), rows = Object.fromEntries(p.accounts.map(r => [r.id, said(r)]));
	assert.deepEqual(rows, { good: ["ok", "44% left", false], low: ["low", "12% left", false], empty: ["used", "Used up", false], out: ["signedOut", "Signed out", true],
		wrong: ["wrongEmail", "Signed in with another email", true], fresh: ["unknown", "No reading yet", false], "google-agy": ["unknown", "No reading yet", false] });
	assert.equal(p.row("empty").backAt, now + 3 * DAY, "the week is empty, so it is back when the week resets");
	assert.deepEqual([p.row("wrong").email, p.row("wrong").signedInAs], ["me@example.com", "wrong@example.com"]);
	assert.equal(p.row("out").email, "out@example.com", "the email it was signed in with");
	assert.deepEqual(p.row("good").windows, [{ name: "5h", left: 80, resetsAt: now + 2 * HOUR }, { name: "week", left: 44.4, resetsAt: now + 3 * DAY }]);
	assert.deepEqual(p.row("out").windows, [], "no numbers for a login that is out");
});

test("an answer holds only what the page reads", t => {
	const s = world(t, s => [claude(s, "good"), claude(s, "out", { refreshTokenExpiresAt: now - DAY })], { good: reading(80, 44) }), p = page(s);
	assert.deepEqual(Object.keys(p.row("good")).sort(), ["act", "email", "endsAt", "endsSoon", "id", "label", "left", "provider", "readAt", "status", "text", "windows"]);
	assert.deepEqual(Object.keys(p.row("out")).sort(), ["act", "email", "id", "label", "provider", "status", "text", "windows"]);
});

test("a window that was reset after the reading is not shown, and one reset before it has no time", t => {
	const s = world(t, s => [claude(s, "a"), claude(s, "b")], { a: reading(5, 50, { fiveHourResetsAt: iso(-60_000), checkedAt: now - HOUR }), b: reading(100, 50, { fiveHourResetsAt: iso(-DAY) }) });
	const p = page(s);
	assert.deepEqual(p.row("a").windows.map(w => w.name), ["week"]); assert.deepEqual(said(p.row("a")), ["ok", "50% left", false]);
	assert.deepEqual(p.row("b").windows[0], { name: "5h", left: 100 });
});

test("a login that ends within 3 days says so; one with a week left does not", t => {
	const s = world(t, s => [claude(s, "soon", { refreshTokenExpiresAt: now + 2 * DAY }), claude(s, "later", { refreshTokenExpiresAt: now + 7 * DAY })], {}), p = page(s);
	assert.deepEqual([p.row("soon").endsAt, p.row("soon").endsSoon, p.row("later").endsSoon], [now + 2 * DAY, true, false]);
});

test("a provider's line is its best account that works, and turns amber when any of them needs a sign-in", t => {
	const all = { a: reading(30, 25), b: reading(100, 0), c: reading(90, 90), d: reading(0, 50) }, out = { refreshTokenExpiresAt: now - DAY };
	let p = page(world(t, s => [claude(s, "b"), claude(s, "a"), claude(s, "c", out)], all));
	assert.deepEqual(p.line("claude"), { provider: "claude", name: "Claude", status: "ok", text: "25% left", left: 25, act: true, out: 1 });
	p = page(world(t, s => [claude(s, "b"), claude(s, "d")], all));
	assert.deepEqual(p.line("claude"), { provider: "claude", name: "Claude", status: "used", text: "Used up", left: 0, backAt: now + 2 * HOUR, act: false, out: 0 }, "the first one that is back");
	p = page(world(t, s => [claude(s, "c", out)], all));
	assert.deepEqual(p.line("claude"), { provider: "claude", name: "Claude", status: "signedOut", text: "Sign in", act: true, out: 1 });
	assert.deepEqual(p.providers.map(l => l.provider), ["claude", "google"], "no line for a provider without an account");
});

test("add makes a row and an empty private folder, and never takes a folder that exists", t => {
	const s = world(t, s => [claude(s, "good")], {}); mkdirSync(join(s.root, ".claude-work")); writeFileSync(join(s.root, ".claude-work/.credentials.json"), login());
	const r = s.run("add", "--provider", "claude", "--name", "  Work ");
	assert.equal(r.code, 0, r.stderr); assert.equal(r.body.added, "work-2");
	const row = r.body.accounts.find(a => a.id === "work-2"); assert.deepEqual([row.label, ...said(row)], ["Work", "signedOut", "Signed out", true]);
	const dir = join(s.root, ".claude-work-2"); assert.equal(statSync(dir).mode & 0o777, 0o700);
	const cx = s.run("add", "--provider", "codex", "--name", "工作"); assert.equal(cx.body.added, "codex"); assert.ok(existsSync(join(s.root, ".codex-codex")));
	assert.deepEqual(JSON.parse(readFileSync(join(s.home, "config.json"), "utf8")).accounts.slice(1), [{ id: "work-2", label: "Work", provider: "claude", configDir: dir }, { id: "codex", label: "工作", provider: "codex", dir: join(s.root, ".codex-codex") }]);
	assert.deepEqual(r.body.add, [{ provider: "claude", name: "Claude" }, { provider: "codex", name: "Codex" }]);
	assert.deepEqual(s.started().filter(l => !l.startsWith("security ")), [], "adding starts no sign-in");
});

test("a refused add says why in plain words and changes nothing", t => {
	const s = world(t, s => [claude(s, "good")], {}), file = join(s.home, "config.json"), before = readFileSync(file, "utf8");
	for (const [args, error] of [[["claude", " "], "Give the account a name"], [["claude", "x".repeat(41)], "Use a name of at most 40 characters"], [["codex", "GOOD"], "There is already an account named GOOD"], [["google", "g"], "Choose Claude or Codex"]]) {
		const r = s.run("add", "--provider", args[0], "--name", args[1]); assert.deepEqual([r.code, r.body], [2, { error }]);
	}
	assert.equal(s.run("add", "x").code, 2); assert.equal(readFileSync(file, "utf8"), before);
});
