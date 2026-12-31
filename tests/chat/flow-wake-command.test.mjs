// @area chat @speed commit
// tools 2027-01-01: outside a session pix asks the host's command (`knobs.chat.wakeCommand`) to wake one. Exit 0 = taken; 3 = its server does
// not run, so pix starts it itself; anything else = refused or not clear, and a second try could start it twice.
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as chat from "../../plugins/chat/chat.ts";
import { startAsleep } from "../../plugins/chat/wake.ts";
import { claimPath, dropClaim } from "../../plugins/shared/start-claim.ts";
import { kvSet } from "../../plugins/shared/phidb.ts";

const root = mkdtempSync(join(tmpdir(), "wake-cmd-")), id = "0bb-wake-1", work = join(root, "work"), asked = join(root, "asked"), script = join(root, "host.mjs");
const sessions = join(process.env.PI_CODING_AGENT_DIR, "sessions", "w"), file = join(sessions, `2027_${id}.jsonl`);
for (const d of [work, sessions]) mkdirSync(d, { recursive: true });
const saved = () => writeFileSync(file, `${JSON.stringify({ type: "session", id, cwd: work })}\n`);
const host = body => writeFileSync(script, `import { appendFileSync, existsSync } from "node:fs"; appendFileSync(${JSON.stringify(asked)}, process.argv.slice(2).join(" ") + (existsSync(${JSON.stringify(claimPath(id))}) ? " claimed" : "") + "\\n"); ${body}`);
const set = wakeCommand => writeFileSync(join(process.env.PHI_HOME, "config.json"), JSON.stringify(wakeCommand === undefined ? {} : { knobs: { chat: { wakeCommand } } }));
const asks = () => existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : [];
const leave = how => chat.join_({ name: "kaji", cwd: work, pid: process.pid, session: id, at: 0, status: "idle", doing: "" }, () => {}, root).close(how);
const started = [], launch = async (cwd, session) => { started.push(session); }, start = (o = {}) => startAsleep("kaji", root, Date.now(), { launch, ...o });
test.beforeEach(() => { rmSync(asked, { force: true }); started.length = 0; dropClaim(id); kvSet("alert-started", {}); saved(); set(script); });

for (const how of ["asleep", "gone"]) for (const [name, body, says, own] of [["0: the host has it", "", true, 0], ["3: no server, pix starts it", "process.exit(3)", true, 1], ["1: refused, no second try", "process.exit(1)", false, 0],
	["2: not understood, no second try", "process.exit(2)", false, 0], ["ended by a signal, no second try", "process.kill(process.pid, 'SIGKILL'); await new Promise(() => {})", false, 0]])
	test(`${how}, exit ${name}`, async () => {
		host(body); leave(how);
		assert.equal(await start(), says); assert.deepEqual(asks(), [`wake ${id}`], "asked once, with the claim free for the host");
		assert.deepEqual(started, own ? [id] : []);
	});

test("no answer in time: no second try", async () => { host("setInterval(() => {}, 1000)"); leave("asleep"); assert.equal(await start({ commandMs: 400 }), false); assert.deepEqual(started, []); });

test("no command set, or its file is gone: nobody was asked, pix starts it", async () => {
	host(""); for (const c of [undefined, "", join(root, "not-there.mjs")]) { set(c); dropClaim(id); leave("asleep"); assert.equal(await start(), true, String(c)); }
	assert.deepEqual([asks(), started], [[], [id, id, id]]);
});

test("inside a session its host answers, and the command is not asked", async () => {
	host(""); leave("asleep"); const pi = { events: { emit: (_n, e) => e.answer(Promise.resolve()) } };
	assert.equal(await start({ pi }), true); assert.deepEqual([asks(), started], [[], []]);
});

test("a session whose chat was deleted: the host is not asked, and its name is free again", async () => {
	host(""); leave("asleep"); rmSync(file); assert.equal(await start(), false); assert.deepEqual([asks(), started, chat.isAsleep("kaji", root)], [[], [], false]);
});
