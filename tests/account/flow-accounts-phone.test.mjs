// @area models @speed pr
// @passes-on-base 2027-01-02: phi tests its routes, its list and its model menu (phi remote/hub/accounts, flow-accounts-*); this keeps what pix hands over
// Accounts on the phone (Kaji's numbers): binding-window % left and reset, the account each session runs on,
// (a record of the account last used; no per-session pick, brook 11-09). No tokens ever reach the page.
import "./phi-host.mjs";
import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
import { seed } from "../helpers/phi-state.mjs";
const jiti = createJiti(import.meta.url);
const home = mkdtempSync(join(tmpdir(), "phi-acct-")), helm = join(home, "helm");
process.env.PHI_PACKAGES = join(import.meta.dirname, "../.."); process.env.PHI_AGY = ""; process.env.PHI_HOME = home; process.env.PHI_HELM_SESSIONS = helm;
mkdirSync(helm); writeFileSync(join(home,"auth.json"), "{}");
const prof = join(home, "claude-mb"); mkdirSync(prof); writeFileSync(join(prof, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "test" } }));
writeFileSync(join(home, "config.json"), JSON.stringify({ accounts: [{ id: "mbench", label: "mbench", configDir: prof }, { id: "own", label: "brook" }, {id:"apple",label:"apple",provider:"codex",dir:home}, {id:"crew",label:"crew",provider:"codex",dir:home}, {id:"retired",label:"retired",disabled:true}] }));
seed(home, "accounts-health.json", {own:{status:429,reason:"quota",at:Date.now()}});
const now = Date.now(), soon = new Date(now + 3 * 3600_000).toISOString();
seed(home, "accounts-usage.json", { own: { left: 30, resetsAt: soon, checkedAt: now }, mbench: { left: 80, checkedAt: now }, apple: {left:99,checkedAt:now,resetsAt:soon}, crew:{left:90,checkedAt:now}, _active: { id: "own" } });
writeFileSync(join(helm, "claude-limits-cache.json"), JSON.stringify({ five_hour_used_percent: 70, five_hour_resets_at: soon, seven_day_used_percent: 20 }));
writeFileSync(join(helm, "codex-limits-cache.json"), JSON.stringify({ seven_day_used_percent: 1, seven_day_resets_at: Math.round(now / 1000) + 86400 }));
const k = await jiti.import("../../plugins/account/accounts.ts");
const { accountsHub, relay: accountsRelayAllowed } = await jiti.import("../../plugins/account/hub.ts");
const { accountRows } = await jiti.import("../../plugins/account/account-rows.ts");

/** What phi's Settings page gets: phi runs this command and never imports this package. */
const listed = () => JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, "../../scripts/accounts.mjs"), "list"], { encoding: "utf8", env: process.env }));

// plugins/account only holds the data (4u 11-13: "never picks"); the one decision (plugins/account/route-decide.ts) spreads
// sessions over accounts (brook 11-16). brook 12-06: there is no pin.
test("auto: a new session takes the account with the fewest live sessions; there is no pin", async () => {
	const { decide } = await jiti.import("../../plugins/account/route-decide.ts");
	const { evidence, seats } = await jiti.import("../../plugins/account/route-log.ts");
	const pick = (s = "new") => decide([{ model: "m", family: "claude" }], evidence(), [], Date.now(), seats(), s)?.accounts;
	assert.equal(k.plan, undefined, "plugins/account has no picker");
	assert.equal(pick()[0], "mbench", "no sessions: the order of accounts.json");
	k.recordAccountUsed("s1", "mbench");
	assert.equal(pick()[0], "own", "mbench has a live session now");
	assert.equal(pick("s1")[0], "mbench", "s1 keeps its account");
	assert.equal(k.choice, undefined); assert.equal(k.setChoice, undefined);
});

test("rows: Kaji's meaning (tighter window, its reset), Codex shown, nothing switchable (no pin), no secrets", async () => {
	k.recordUsage("own", { left: 30, resetsAt: soon });
	const rows = accountRows(now);
	const own = rows.find(r => r.id === "own"), cx = rows.find(r => r.id === "apple");
	assert.equal(own.left, 30); assert.equal(own.resetsAt, soon);
	assert.equal(own.canSwitch, undefined); assert.equal(own.lastResponse.status,429); assert.ok(own.observedAt>=now);
	assert.equal(cx.left, 99); assert.ok(rows.some(r=>r.id==="crew")); assert.ok(!rows.some(r=>r.id==="retired")); assert.equal(cx.canSwitch, undefined);
	assert.doesNotMatch(JSON.stringify(rows), /token|secret|configDir|credential|claude-mb/i);
});

test("hub: the list and remove routes are phi's; no session account endpoint (brook 11-09); session rows carry the account last used", async () => {
	const calls = [];
	const inst = accountsHub()({ refreshSession: id => calls.push(id) });
	assert.equal(inst.route("GET", "/api/accounts", async () => ({})), undefined); assert.equal(inst.route("POST", "/api/accounts/remove", async () => ({})), undefined);
	assert.equal(inst.route("POST", "/api/sessions/abc/account", async () => ({ account: "mbench" })), undefined);
	assert.deepEqual(calls, []);
	k.recordAccountUsed("abc", "mbench");
	assert.deepEqual(inst.summary("abc"), { account: "mbench" });
	assert.ok(accountsRelayAllowed("/api/accounts/signin", "POST")); assert.ok(!accountsRelayAllowed("/api/sessions/abc/account", "POST"));
	assert.ok(!accountsRelayAllowed("/api/accounts", "GET")); assert.ok(!accountsRelayAllowed("/api/accounts/remove", "POST"));
});

test("the list phi's Settings page gets: each account once, by its label; no removed one, no secret", () => {
	const text = JSON.stringify(listed().accounts);
	assert.equal(listed().accounts.length, 4);
	for (const label of ["mbench", "brook", "apple", "crew"]) assert.ok(text.includes(label), `${label} is listed`);
	assert.doesNotMatch(text, /retired|accessToken|refreshToken/);
});

 test("limit response does not freshen usage; removal keeps the login", async () => {
 const before=k.usage().own.checkedAt; k.noteOutcome("own",429,"quota"); assert.equal(k.usage().own.checkedAt,before);
 assert.ok(k.removeRegistration("apple")); assert.ok(!k.inventory().some(a=>a.id==="apple"));
 assert.ok((await import("node:fs")).existsSync(join(home,"auth.json")));
 });
