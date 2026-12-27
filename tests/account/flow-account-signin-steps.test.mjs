// @area models @speed commit
// brook 2026-12-27 (accounts panel): "Sign in, one step at a time ... Cancel, Try again ... The wrong email says which one was used and which
// is needed. Survives a reload of the page and a switch to Safari and back." What the hub answers at each step, in plain words. The pane
// texts are what the real logins print (Claude Code 2.1.322 and Codex 0.163, run on 2026-12-27 with a made-up code).
import "./phi-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const T = mkdtempSync(join(tmpdir(), "signin-steps-"));
process.env.HOME = T; process.env.PHI_HOME = T; process.env.PHI_HELM_SESSIONS = join(T, "helm"); process.env.PHI_AGY = "";
const K = await import("../../plugins/account/accounts.ts"), H = await import("../../plugins/account/hub.ts");
const { accountPage } = await import("../../plugins/account/account-page.ts"), { checkFinished } = await import("../../plugins/account/signin.ts");
const { registerHubPlugin } = await import("../../plugins/shared/hub-plugin.ts"), { kvGet } = await import("../../plugins/account/store.ts");

const LINK = "https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&state=x", SECRET = "typed-secret-code#abc";
const CLAUDE = `Opening browser to sign in…\nIf the browser didn't open, visit: ${LINK}\nPaste code here if prompted > `;
const HALF = `${CLAUDE}Invalid code. Please make sure the full code was copied.\n`;
const REFUSED = `${CLAUDE}Login failed: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt.\nSign-in failed (exit 1). Done. This tab can close.\n`;
const CODEX = "1. Open this link in your browser and sign in to your account\n   https://auth.openai.com/codex/device\n2. Enter this one-time code (expires in 15 minutes)\n   99XC-KFROE\n";
const DONE = "\nDone. This tab can close.\n", KEYS = ["step", "url", "code", "paste", "email", "signedInAs", "error"];

let clock = Date.now(); // one phi.db for all tests, so time only goes forward
/** The hub with one Claude (pinned to me@x) and one Codex account, a pane per login, a clock and the answer of the check. */
function world() {
	const cl = mkdtempSync(join(T, "cl-")), cx = mkdtempSync(join(T, "cx-")), as = email => writeFileSync(join(cl, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: email } }));
	as("me@x"); writeFileSync(join(T, "config.json"), JSON.stringify({ accounts: [{ id: "cl", label: "Cl", provider: "claude", configDir: cl, email: "me@x" }, { id: "cx", label: "Cx", provider: "codex", dir: cx }] }));
	const w = { now: clock += 3 * 3_600_000, panes: {}, made: 0, answer: { ok: true }, cl, cx, as }, name = args => args[args.indexOf("-t") + 1]?.replace(/^=|:$/g, "");
	const tmux = async args => {
		if (args.includes("new-session")) { w.panes[args[args.indexOf("-s") + 1]] = ""; w.made++; return { code: 0, out: "" }; }
		const there = name(args) in w.panes, out = w.panes[name(args)] ?? ""; if (args.includes("kill-session")) delete w.panes[name(args)];
		return { code: there ? 0 : 1, out };
	};
	w.deps = { tmux, ensure: async () => {}, now: () => w.now, check: async () => typeof w.answer === "function" ? w.answer() : w.answer };
	const hub = H.accountsHub(w.deps)({});
	w.post = async (path, body = {}) => (await hub.route("POST", `/api/accounts/signin${path}`, async () => body));
	w.start = id => w.post("", { id });
	w.see = async id => { const { body } = await hub.route("GET", `/api/accounts/signin/${id}`, async () => ({})); return Object.fromEntries(KEYS.filter(k => body[k] !== undefined).map(k => [k, body[k]])); };
	w.row = id => accountPage(w.now).accounts.find(r => r.id === id);
	return w;
}

test("Claude: start, link, code, check, done; each step can be asked again after a reload", async () => {
	const w = world(), email = "me@x"; await w.post("/cl/cancel");
	assert.deepEqual(await w.see("cl"), { step: "none", paste: false, email });
	await w.start("cl"); assert.deepEqual(await w.see("cl"), { step: "starting", paste: false, email }); assert.equal(w.row("cl").signingIn, true);
	w.panes["signin-cl"] = CLAUDE; const open = { step: "open", url: LINK, paste: true, email };
	assert.deepEqual(await w.see("cl"), open); assert.deepEqual(await w.see("cl"), open); await w.start("cl"); assert.equal(w.made, 1, "a second device joins it");
	await w.post("/cl/input", { text: SECRET }); assert.equal((await w.see("cl")).step, "checking"); assert.equal((await w.see("cl")).paste, false);
	w.now += 3_000; w.panes["signin-cl"] = CLAUDE + DONE;
	assert.equal((await w.see("cl")).step, "done"); assert.equal(w.row("cl").signingIn, undefined);
	assert.doesNotMatch(JSON.stringify(kvGet("account-check", {})), /typed-secret/, "the typed code is kept nowhere");
});

test("a code that is not whole may be pasted again; a refused one says so, and Try again starts a new login", async () => {
	const w = world(); await w.start("cl"); w.panes["signin-cl"] = CLAUDE; await w.post("/cl/input", { text: "half" });
	w.panes["signin-cl"] = HALF; let s = await w.see("cl"); assert.deepEqual([s.step, s.paste, s.error], ["open", true, "That is not the whole code. Copy it again."]);
	await w.post("/cl/input", { text: "x#y" }); assert.equal((await w.see("cl")).step, "checking", "the old refusal does not count for the new code");
	w.now += 31_000; assert.equal((await w.see("cl")).step, "open", "nothing happened: he can type again");
	w.answer = { ok: false, reason: "no login" }; w.panes["signin-cl"] = REFUSED;
	s = await w.see("cl"); assert.deepEqual([s.step, s.error], ["failed", "That code was not accepted. Try again to get a new one."]); assert.equal(w.row("cl").signingIn, undefined);
	delete w.panes["signin-cl"]; assert.deepEqual((await w.see("cl")).error, s.error, "also when the login has gone");
	w.panes["signin-cl"] = REFUSED; w.now += 1_000; await w.start("cl"); assert.equal(w.made, 2); s = await w.see("cl"); assert.deepEqual([s.step, s.error], ["starting", undefined]);
});

test("the wrong email: which one was used and which is needed", async () => {
	const w = world(); await w.start("cl"); w.as("other@x"); w.answer = { ok: false, state: "wrongLogin", reason: "signed in as other@x, expected me@x" }; w.panes["signin-cl"] = CLAUDE + DONE; w.now += 1;
	const { url: _, ...s } = await w.see("cl");
	assert.deepEqual(s, { step: "wrongEmail", paste: false, email: "me@x", signedInAs: "other@x" });
});

test("Codex: the link comes with its code, nothing to paste; a code that ran out says so", async () => {
	const w = world(); await w.start("cx"); w.panes["signin-cx"] = CODEX.split("2.")[0]; assert.equal((await w.see("cx")).step, "starting", "not before the code is there");
	w.panes["signin-cx"] = CODEX; assert.deepEqual(await w.see("cx"), { step: "open", url: "https://auth.openai.com/codex/device", code: "99XC-KFROE", paste: false });
	w.now += 1; w.answer = { ok: false, reason: "no login" }; w.panes["signin-cx"] = "Error: device code expired\nSign-in failed (exit 1). Done. This tab can close.\n";
	assert.equal((await w.see("cx")).error, "The code ran out. Try again to get a new one.");
});

test("a check that takes long is `checking`, in an answer that comes in time; no network is said as that", async t => {
	const w = world(); await w.start("cl"); let end; w.answer = () => new Promise(r => { end = r; }); w.panes["signin-cl"] = CLAUDE + DONE; w.now += 1;
	t.mock.timers.enable({ apis: ["setTimeout"] }); const asked = w.see("cl"); for (let i = 0; i < 20; i++) await Promise.resolve(); t.mock.timers.tick(5_000);
	assert.equal((await asked).step, "checking"); t.mock.timers.reset();
	end({ ok: false, reason: "fetch failed" }); await new Promise(r => setImmediate(r)); assert.equal((await w.see("cl")).error, "The Mac could not reach the provider. Try again.");
});

test("cancel ends the login and leaves the account as it was; one that nobody finishes ends after an hour", async () => {
	const w = world(), before = w.row("cl"); await w.start("cl"); w.panes["signin-cl"] = CLAUDE; assert.equal(w.row("cl").signingIn, true); const r = await w.post("/cl/cancel");
	assert.deepEqual([r.status, r.body, w.panes], [200, { cancelled: true }, {}]); assert.equal((await w.see("cl")).step, "none"); assert.deepEqual(w.row("cl"), before);
	assert.equal((await w.post("/nobody/cancel")).status, 404);
	await w.start("cl"); w.panes["signin-cl"] = CLAUDE; w.now += 59 * 60_000; await checkFinished(w.deps); assert.ok(w.panes["signin-cl"]); w.now += 2 * 60_000; await checkFinished(w.deps);
	assert.deepEqual(w.panes, {}); assert.equal(w.row("cl").signingIn, undefined);
	registerHubPlugin("accounts", H.accountsHub(), H.relay); assert.ok(H.relay("/api/accounts/signin/cl/cancel", "POST")); assert.ok(!H.relay("/api/accounts/signin/cl/cancel", "GET"));
});

test("an added account keeps the email of its first sign-in; a second one with another email is wrong", async () => {
	const w = world(), list = JSON.parse(readFileSync(join(T, "config.json"), "utf8")).accounts; delete list[0].email; writeFileSync(join(T, "config.json"), JSON.stringify({ accounts: list }));
	await w.start("cl"); w.as("new@x"); w.panes["signin-cl"] = CLAUDE + DONE; w.now += 1; assert.equal((await w.see("cl")).step, "done");
	assert.equal(K.inventory().find(a => a.id === "cl").email, "new@x"); w.as("other@x"); assert.deepEqual([w.row("cl").status, w.row("cl").email, w.row("cl").signedInAs], ["wrongEmail", "new@x", "other@x"]);
});

test("a session's account is the one of the provider it used last", async () => {
	const w = world(); mkdirSync(w.cx, { recursive: true }); writeFileSync(join(w.cx, "auth.json"), "{}"); const of = () => H.accountsHub()({}).summary("s1")?.account;
	assert.equal(of(), undefined); K.recordAccountUsed("s1", "google-agy", "google"); assert.equal(of(), "google-agy");
	await new Promise(r => setTimeout(r, 3)); K.recordAccountUsed("s1", "cx", "codex"); assert.equal(of(), "cx");
});
