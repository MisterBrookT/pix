// @area models @speed commit
// tools 2026-12-28 (accounts are phi's): `accounts.mjs check` for a Codex login, offline. The real command runs; only its fetch is a stand-in.
// brook 12-19: a login of another email is refused, and the ~/.codex shared with the ChatGPT app is never renewed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { seed } from "../helpers/phi-state.mjs";
import { scratch } from "./accounts-scratch.mjs";

const at = path => fileURLToPath(new URL(path, import.meta.url)), now = Math.floor(Date.now() / 1000), SECRET = "FAKESECRET";
const jwt = (exp, email = "cx@example.com", acct = "acct") => `h.${Buffer.from(JSON.stringify({ exp, email, "https://api.openai.com/auth": { chatgpt_account_id: acct } })).toString("base64url")}.${SECRET}`;
const GOOD = jwt(now + 9999), OLD = jwt(now - 10), NEW = jwt(now + 20_000);
const usage = { status: 200, body: { rate_limit: { primary_window: { used_percent: 30, reset_at: now + 3600 }, secondary_window: { used_percent: 10, reset_at: now + 86_400 } } } };

/** One Codex account whose access token is `access`; `check` runs the command against these answers. */
function world(t, access, { dir = "cx", ...more } = {}) {
	const s = scratch(t), home = join(s.root, dir), auth = join(home, "auth.json"), answers = join(s.root, "answers.json");
	mkdirSync(home, { recursive: true });
	writeFileSync(auth, JSON.stringify({ auth_mode: "chatgpt", tokens: { id_token: access, access_token: access, refresh_token: `r1-${SECRET}`, account_id: "acct" } }), { mode: 0o600 });
	s.save([{ id: "cx", label: "cx", provider: "codex", dir: home, ...more }]);
	const list = () => readFileSync(join(s.home, "config.json"), "utf8"), before = [list(), readFileSync(auth, "utf8")];
	const check = given => {
		writeFileSync(answers, JSON.stringify(given));
		const env = { ...process.env, HOME: s.root, PHI_HOME: s.home, PHI_AGY: "", PHI_HELM_SESSIONS: join(s.root, "helm"), PATH: `${join(s.root, "bin")}:${process.env.PATH}`, FAKE_CODEX: answers };
		for (const k of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"]) delete env[k];
		const r = spawnSync(process.execPath, ["--import", at("./fake-codex-fetch.mjs"), at("../../scripts/accounts.mjs"), "check", "--id", "cx"], { encoding: "utf8", env });
		assert.ok(!`${r.stdout}${r.stderr}`.includes(SECRET), "no token in the output"); assert.equal(r.status, 0, r.stderr);
		assert.equal(list(), before[0], "the list stays as it is");
		return JSON.parse(r.stdout);
	};
	const calls = () => existsSync(`${answers}.calls`) ? readFileSync(`${answers}.calls`, "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
	return { s, auth, check, calls, fact: () => s.run("facts").body.accounts.cx, kept: () => readFileSync(auth, "utf8") === before[1] };
}

test("a good login passes with one usage call, and that clears an older refusal", t => {
	const w = world(t, GOOD);
	seed(w.s.home, "accounts-health", { cx: { status: 401, reason: "dead", at: Date.now() - 60_000, loginMtime: statSync(w.auth).mtimeMs } });
	assert.equal(w.fact().state, "signedOut", "refused before");
	assert.deepEqual(w.check({ usage }), { ok: true, signedInAs: "cx@example.com" });
	assert.deepEqual(w.calls(), [{ name: "usage", auth: `Bearer ${GOOD}`, account: "acct", refresh: null }]); assert.ok(w.kept());
	const f = w.fact(); assert.deepEqual([f.state, f.left, f.windows.map(x => x.left)], ["ok", 70, [70, 90]]);
});

test("a login near its end is renewed once, saved, and the new one is checked", t => {
	const w = world(t, OLD); assert.equal(w.check({ usage, token: { status: 200, body: { access_token: NEW, refresh_token: `r2-${SECRET}` } } }).ok, true);
	assert.deepEqual(w.calls().map(c => [c.name, c.auth ?? c.refresh]), [["token", `r1-${SECRET}`], ["usage", `Bearer ${NEW}`]]);
	const saved = JSON.parse(readFileSync(w.auth, "utf8")).tokens; assert.deepEqual([saved.access_token, saved.refresh_token], [NEW, `r2-${SECRET}`]); assert.equal(statSync(w.auth).mode & 0o777, 0o600);
});

test("a refused login, a refused renewal and a dead network fail with the reason, and the login file stays", t => {
	for (const [access, given, why] of [[GOOD, { usage: { status: 401 } }, /HTTP 401/], [GOOD, { usage: { status: 503 } }, /HTTP 503/], [OLD, { token: { status: 400 } }, /token refresh failed \(400\)/], [GOOD, {}, /fetch failed/], [OLD, {}, /fetch failed/]]) {
		const w = world(t, access), r = w.check(given); assert.equal(r.ok, false); assert.match(r.reason, why); assert.ok(w.kept(), String(why));
	}
});

test("a renewal that answers with another person's login is not saved", t => {
	const w = world(t, OLD), r = w.check({ usage, token: { status: 200, body: { access_token: jwt(now + 9999, "other@example.com", "other") } } });
	assert.equal(r.ok, false); assert.match(r.reason, /not renewed/); assert.ok(w.kept()); assert.deepEqual(w.calls().map(c => c.name), ["token"]);
});

test("another email than the account's, or the shared ~/.codex, is refused before any call", t => {
	let w = world(t, OLD, { email: "me@example.com" }), r = w.check({ usage });
	assert.deepEqual([r.ok, r.state, r.signedInAs], [false, "wrongLogin", "cx@example.com"]); assert.deepEqual(w.calls(), []); assert.ok(w.kept());
	w = world(t, OLD, { dir: ".codex" }); r = w.check({ usage, token: { status: 200, body: { access_token: NEW } } });
	assert.equal(r.ok, false); assert.match(r.reason ?? "", /shared with the ChatGPT app/); assert.deepEqual(w.calls(), []); assert.ok(w.kept());
});
