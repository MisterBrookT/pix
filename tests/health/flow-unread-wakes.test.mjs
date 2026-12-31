// @area health @speed commit
// tools 2027-01-01: a wake that was refused must not leave an alert unread in a sleeping session. Health's next run asks again; after 3 tries the lead is told, once.
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as chat from "../../plugins/chat/chat.ts";
import { deliverAlert } from "../../plugins/chat/alert.ts";
import { alertsProblem } from "../../plugins/health/alerts.ts";
import { applyResults } from "../../plugins/health/runner.ts";
import { tell } from "../../plugins/health/tell.ts";
import { cannotWake, checkUnreadWakes } from "../../plugins/health/unread-wakes.ts";
import { claimStart, dropClaim } from "../../plugins/shared/start-claim.ts";
import { kvSet } from "../../plugins/shared/phidb.ts";

const id = "0bc-unread-1", MIN = 60_000; let root, asked, script, at, open = [];
const sessions = join(process.env.PI_CODING_AGENT_DIR, "sessions", "u");
const host = code => writeFileSync(script, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(asked)}, "x"); process.exit(${code})`);
const asks = () => existsSync(asked) ? readFileSync(asked, "utf8").length : 0;
const join_ = (name, session, got = []) => { const r = chat.join_({ name, cwd: root, pid: process.pid, session, at: 0, status: "idle", doing: "" }, n => got.push(n), root); open.push(r); return r; };
const alert = text => deliverAlert({ to: "kaji", from: "t", key: `k ${root}`, text }, { root, now: at });
const settings = receiver => () => ({ receiver, send: true, remindHours: 4, rules: {} });
/** One Health run, nine minutes after the last, as in a session (a start's cooldown is ten). */
const run = async (receiver = "boss", lead = "boss", repos = {}) => { at += 9 * MIN; const r = await checkUnreadWakes(at, root); await applyResults(r, a => tell(a, { root, now: at, settings: settings(receiver), lead: () => lead }), () => ({ lead, repos })); return r; };
const inbox = name => { try { return readdirSync(join(root, name, "inbox")).length; } catch { return 0; } };
test.beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "unread-")); asked = join(root, "asked"); script = join(root, "host.mjs"); at = Date.now();
	mkdirSync(sessions, { recursive: true }); writeFileSync(join(sessions, `2027_${id}.jsonl`), `${JSON.stringify({ type: "session", id, cwd: root })}\n`);
	writeFileSync(join(process.env.PHI_HOME, "config.json"), JSON.stringify({ knobs: { chat: { wakeCommand: script } } }));
	for (const k of ["alert-started", "wake-tried", "alert-sent", "alert-sent-at", "alert-sent-run"]) kvSet(k, {});
	kvSet("health-quiet", []); dropClaim(id);
});
test.afterEach(() => { for (const r of open.splice(0)) r.close(); rmSync(root, { recursive: true, force: true }); });

for (const how of ["asleep", "gone"]) {
	test(`${how}: refused, then taken: started once, the message is read once`, async () => {
		join_("kaji", id).close(how); host(1); await alert("disk"); assert.equal(asks(), 1);
		host(0); await run(); assert.equal(asks(), 2, "asked again at the next run");
		const got = []; join_("kaji", id, got); assert.equal(got.length, 1); assert.match(got[0].text, /disk/);
		await run(); await run(); assert.deepEqual([asks(), got.length], [2, 1], "up and read: never again");
	});
	test(`${how}: refused, but it came up: no second start`, async () => {
		join_("kaji", id).close(how); host(1); await alert("disk"); const got = []; join_("kaji", id, got);
		await run(); assert.deepEqual([asks(), got.length], [1, 1]);
	});
}
test("up, with its mail not read yet: no second start", async () => {
	join_("kaji", id).close("asleep"); host(1); await alert("disk"); join_("kaji", id); chat.send("t", "kaji", "just now", root);
	assert.equal(inbox("kaji"), 1); await run(); assert.equal(asks(), 1);
});
test("someone is starting it: this run leaves it alone, and it is no try", async () => {
	join_("kaji", id).close("asleep"); host(1); await alert("disk"); claimStart(id, undefined, at);
	assert.deepEqual(await checkUnreadWakes(Date.now(), root), []); assert.equal(asks(), 1);
	dropClaim(id); await run(); assert.equal(asks(), 2);
});
test("down after 3 tries: the lead is told once, and once more that it is fixed", async () => {
	const lead = []; join_("boss", "0bc-boss", lead); join_("kaji", id).close("asleep"); host(1); await alert("disk");
	const heard = async () => { await new Promise(r => setTimeout(r, 50)); return lead.length + inbox("boss"); };
	await run(); await run(); assert.deepEqual([asks(), await heard()], [3, 0]);
	for (let i = 0; i < 30; i++) await run();
	assert.equal(asks(), 3, "no more tries"); assert.equal(await heard(), 1, "told once, also five hours later");
	join_("kaji", id); await run(); assert.equal(await heard(), 2);
});
test("the one that is down is the receiver: the lead is told, not itself", async () => {
	join_("chief", "0bc-chief").close("gone"); join_("kaji", id).close("asleep"); host(1); await alert("disk");
	for (let i = 0; i < 4; i++) await run("kaji", "chief");
	assert.deepEqual([inbox("kaji"), inbox("chief")], [1, 1]);
});
for (const [name, repos, who] of [["phi's owner", { phi: "waker", pix: "helper" }, "waker"], ["pix's owner when phi has none", { pix: "helper" }, "helper"], ["pix's owner when phi's is the one down", { phi: "kaji", pix: "mender" }, "mender"]])
	test(`the one that is down is receiver and lead: ${name} hears it, once, and the page is red`, async () => {
		const others = ["waker", "helper", "mender"], heard = {}; for (const o of others) join_(o, `0bc-${o}`, heard[o] = []);
		const problem = () => alertsProblem(settings("kaji")(), () => true, n => cannotWake(n, root)), total = async o => { await new Promise(r => setTimeout(r, 50)); return heard[o].length + inbox(o); };
		join_("kaji", id).close("asleep"); host(1); await alert("disk"); assert.equal(problem(), undefined);
		for (let i = 0; i < 12; i++) await run("kaji", "kaji", repos);
		for (const o of others) assert.equal(await total(o), o === who ? 1 : 0, o);
		assert.equal(inbox("kaji"), 1, "nothing more to the one that is down");
		assert.match(problem(), /kaji gets the health alerts and cannot be woken/);
		join_("kaji", id); assert.equal(problem(), undefined, "up again: no red");
	});
test("mail that was only queued wakes nobody", async () => {
	join_("kaji", id).close("asleep"); host(0); chat.send("t", "kaji", "later", root); await run(); assert.equal(asks(), 0);
});
