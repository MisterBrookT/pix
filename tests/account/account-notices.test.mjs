// @area models @speed commit
// brook 2026-12-27: "Told when an account signs out ... one notice, once per account. And before a login ends when we know the date".
// Claude yinghao had been signed out for two days and nobody told him.
import "./phi-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountNotice } from "../../plugins/account/account-notices.ts";
import { startAccountNotices } from "../../plugins/account/hub.ts";
import { kvSet } from "../../plugins/account/store.ts";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "account-notices-"));

const MIN = 60_000, DAY = 1440 * MIN, T = 1_800_000_000_000;
const row = (id, o = {}) => ({ id, label: id.toUpperCase(), provider: "claude", status: "ok", act: false, ...o });
const OUT = { status: "signedOut", act: true }, soon = at => ({ endsAt: at, endsSoon: true });
/** Asks at each minute given -> what was said, by minute. */
const say = steps => { kvSet("account-notices", {}); return steps.flatMap(([min, ...rows]) => { const n = accountNotice(rows, T + min * MIN); return n ? [[min, n.title, n.body]] : []; }); };

test("an account that signs out is told once, and again only after it has worked in between", () => {
	const out = row("a", OUT);
	assert.deepEqual(say([[0, row("a")], [5, out], [10, out], [15, out], [20, out], [2000, out], [2005, row("a", { status: "used" })], [2010, out], [2020, out], [2025, out]]),
		[[15, "Claude is signed out", "A needs a new sign-in."], [2020, "Claude is signed out", "A needs a new sign-in."]]);
	assert.deepEqual([accountNotice([row("a")], T), accountNotice([out], T + MIN), accountNotice([out], T + 12 * MIN)].at(-1), { title: "Claude is signed out", body: "A needs a new sign-in.", session: "", tag: "accounts", view: "accounts" });
});

test("nothing for one refused reading, an account never signed in, a silent keychain or while he signs in", () => {
	const out = row("a", OUT);
	assert.deepEqual(say([[0, row("a")], [5, out], [10, row("a")], [16, out], [20, row("a")]]), []);
	assert.deepEqual(say([[0, out], [20, out], [40, out]]), [], "out from the start");
	assert.deepEqual(say([[0, row("a")], [5, row("a", { status: "unknown" })], [60, row("a", { status: "unknown" })]]), []);
	assert.deepEqual(say([[0, row("a")], [5, out], [20, { ...out, signingIn: true }], [25, row("a")]]), []);
});

test("a login that ends soon is told once per login", () => {
	const end = T + 3 * DAY - MIN, day = 1440;
	assert.deepEqual(say([[0, row("a", soon(end))], [5, row("a", soon(end + 10 * MIN))], [2 * day, row("a", soon(end))], [2 * day + 5, row("a", { endsAt: T + 32 * DAY })], [30 * day, row("a", soon(T + 32 * DAY))]]),
		[[0, "Claude login ends in 3 days", "A: sign in again before then."], [30 * day, "Claude login ends in 2 days", "A: sign in again before then."]]);
	assert.equal(say([[0, row("a", soon(T + 60 * MIN))]])[0][1], "Claude login ends within a day");
});

test("several at once are one notice", () => {
	const b = row("b", { provider: "codex" });
	assert.deepEqual(say([[0, row("a"), b, row("c")], [5, row("a", OUT), { ...b, ...OUT }, row("c")], [15, row("a", OUT), { ...b, ...OUT }, row("c", soon(T + 2 * DAY))]]),
		[[15, "Accounts need a sign-in", "A is signed out. B is signed out. C ends in 2 days."]]);
});

test("the hub job says it, and stops", async () => {
	kvSet("account-notices", { a: { worked: true, outSince: Date.now() - 11 * MIN } }); const said = [], reads = [];
	const stop = startAccountNotices(async () => { reads.push(1); return [row("a", OUT)]; }, n => said.push(n.title), { firstMs: 1, everyMs: 5 });
	for (let i = 0; i < 200 && reads.length < 3; i++) await new Promise(r => setTimeout(r, 5));
	stop(); assert.deepEqual(said, ["Claude is signed out"]); const n = reads.length; await new Promise(r => setTimeout(r, 25)); assert.ok(reads.length <= n + 1);
});
