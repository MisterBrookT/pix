// @area tools @speed commit
// Rules (tools, 2026-12-25): with the setting on, a new commit of main goes live by itself; a commit is taken once, so going back
// stays back; one that fails keeps the old version, is tried twice, and its owner is told once.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { look, movedFiles } from "../../scripts/follow.mjs";
import { notReadLive } from "../../scripts/not-read-live.mjs";

function world(o = {}) {
	const w = { on: true, live: "aaa", main: "aaa111", state: {}, tried: [], told: [], logged: [], moved: ["plugins/a.ts"], result: { code: 0, out: "[update] live" }, built: [], buildResult: { code: 0, out: "" }, ...o };
	w.look = () => look({ enabled: () => w.on, live: () => w.live, newest: () => w.main, moved: () => { if (w.moved instanceof Error) throw w.moved; return w.moved; }, load: () => w.state, save: s => { w.state = s; }, log: m => { w.logged.push(m); }, tell: async (_s, t) => { w.told.push(t); },
		hasBefore: () => !!w.before, build: sha => { w.built.push(sha); return w.buildResult; }, before: sha => w.before(sha),
		update: sha => { w.tried.push(sha); if (w.result.code === 0) w.live = sha.slice(0, 3); return w.result; } });
	return w;
}

test("off, or nothing installed: main is not even asked", async () => {
	for (const o of [{ on: false }, { live: undefined }]) { const w = world({ ...o, main: "bbb111" }); await w.look(); assert.deepEqual([w.tried, w.state], [[], {}]); }
});

test("a new commit goes live once; going back stays back until main moves again", async () => {
	const w = world(); assert.equal(await w.look(), "up to date"); w.main = "bbb111"; assert.equal(await w.look(), "updated"); assert.equal(w.live, "bbb");
	w.live = "aaa"; assert.equal(await w.look(), "dealt with"); assert.equal(w.live, "aaa");
	w.main = "ccc111"; assert.equal(await w.look(), "updated"); assert.deepEqual(w.tried, ["bbb111", "ccc111"]); assert.deepEqual(w.told, []);
});

test("a version installed by hand and taken back is not installed again", async () => {
	const w = world({ live: "bbb", main: "bbb111" }); await w.look(); w.live = "aaa"; await w.look(); assert.deepEqual(w.tried, []);
});

test("a failing commit is tried twice and told once; the next commit is tried again", async () => {
	const w = world({ main: "bbb111", result: { code: 1, out: "building\n[update] nothing was switched: no answer" } });
	for (let i = 0; i < 5; i++) await w.look();
	assert.equal(w.tried.length, 2); assert.equal(w.told.length, 1); assert.match(w.told[0], /aaa stays: .*no answer/); assert.equal(w.live, "aaa");
	w.main = "ccc111"; w.result = { code: 0, out: "" }; assert.equal(await w.look(), "updated");
});

// tools 2027-01-02: what looks at a version before it goes live only reports; nothing it does keeps a version from going live.
test("a script before live: its answer is logged and the version goes live, whatever it says; without one nothing is built first", async () => {
	for (const said of ["good, 20 s", "bad, 20 s: x", "broken, no answer after 180 s", new Error("no such thing")]) {
		const order = [], w = world({ main: "bbb111", before: async sha => { order.push(["before", sha, w.live, [...w.tried]]); if (said instanceof Error) throw said; return said; } });
		assert.equal(await w.look(), "updated"); assert.deepEqual([w.live, w.built, w.tried, w.told], ["bbb", ["bbb111"], ["bbb111"], []]);
		assert.deepEqual(order, [["before", "bbb111", "aaa", []]], "once, before the switch"); assert.match(w.logged[0], new RegExp(`^bbb111 check before live: ${said.message ? "broken: no such thing" : said}`));
	}
	const w = world({ main: "bbb111" }); await w.look(); assert.deepEqual([w.built, w.tried], [[], ["bbb111"]]);
	const t = world({ main: "bbb111", moved: ["tests/a.test.mjs"], before: () => assert.fail("no release, no check") }); assert.equal(await t.look(), "no release");
});

test("a script before live: a build that fails counts as before, and the script is not asked; going back or off during the check stays", async () => {
	const w = world({ main: "bbb111", buildResult: { code: 1, out: "[update] nothing was switched: no answer" }, before: () => assert.fail("nothing to look at") });
	assert.equal(await w.look(), "failed"); assert.equal(await w.look(), "given up"); assert.deepEqual([w.tried, w.told.length, w.live], [[], 1, "aaa"]);
	const back = world({ main: "bbb111", before: async () => { back.live = "old"; return "good"; } });
	assert.equal(await back.look(), "changed by hand"); assert.equal(await back.look(), "dealt with"); assert.deepEqual([back.tried, back.live], [[], "old"]);
	const off = world({ main: "bbb111", before: async () => { off.on = false; return "good"; } }); assert.equal(await off.look(), "off"); assert.deepEqual([off.tried, off.live], [[], "aaa"]);
});

test("an update by hand that is running is no failed try", async () => {
	const w = world({ main: "bbb111", result: { code: 1, out: "nothing was switched: another update is running (pid 5)" } });
	for (let i = 0; i < 3; i++) assert.equal(await w.look(), "busy"); assert.deepEqual(w.told, []);
});

test("live, but the hub did not follow: the owner hears it", async () => {
	const w = world({ main: "bbb111", result: { code: 0, out: "[update] live\n[update] phi's hub NOT renewed: x" } }); await w.look(); assert.match(w.told[0], /is live, but: .*NOT renewed/);
});

// tools 12-26: a merge of tests or docs only reloaded every session for files no session reads.
test("tests or docs only: nothing is installed, nobody is told; the next code commit goes live", async () => {
	const w = world({ main: "bbb111", moved: ["tests/a/b.test.mjs", "docs/a.md"] });
	assert.equal(await w.look(), "no release"); assert.equal(await w.look(), "dealt with"); assert.deepEqual([w.tried, w.told, w.live], [[], [], "aaa"]);
	w.main = "ccc111"; w.moved = ["tests/a/b.test.mjs", "plugins/a.ts"]; assert.equal(await w.look(), "updated"); assert.deepEqual(w.tried, ["ccc111"]);
});

// 2027-01-01: a tests-only merge (72fc6452) reloaded every session, and the log did not say why.
test("git cannot tell what moved: the next looks ask again, and the log says why", async () => {
	const w = world({ main: "bbb111", moved: Object.assign(new Error("Command failed: git diff"), { stderr: "fatal: bad object bbb111\nUse '--' to separate paths" }) });
	assert.equal(await w.look(), "cannot tell"); assert.deepEqual(w.tried, []); assert.match(w.logged[0], /look 1 of 4: fatal: bad object/);
	w.moved = ["tests/a.test.mjs"]; assert.equal(await w.look(), "no release"); assert.deepEqual([w.tried, w.told, w.live], [[], [], "aaa"]);
});

test("git never can tell: the commit is installed on the fourth look, so code is not held back; a new commit counts from one", async () => {
	const w = world({ main: "bbb111", moved: new Error("no") });
	assert.equal(await w.look(), "cannot tell"); w.main = "ccc111";
	for (let i = 0; i < 3; i++) assert.equal(await w.look(), "cannot tell"); assert.equal(await w.look(), "updated"); assert.deepEqual(w.tried, ["ccc111"]);
});

test("git says that no file moved: it is installed", async () => {
	const w = world({ main: "bbb111", moved: [] }); assert.equal(await w.look(), "updated");
});

test("which files the live version does not read", () => {
	for (const f of ["tests/a.test.mjs", "tests/remote/web/a.test.mjs", "tests/account/scratch.mjs", "docs/a.md", "docs/method/a.md", "tests/quarantine.json", "tests/knip-baseline.json"]) assert.equal(notReadLive([f]), true, f);
	for (const f of ["tests/helpers/hermetic.mjs", "tests/fixtures/a.mjs", "tests/other.json", "docs/shot.png", "plugins/a/README.md", "README.md", "package.json", "scripts/test.mjs"]) {
		assert.equal(notReadLive([f]), false, f); assert.equal(notReadLive(["tests/a.test.mjs", f]), false, f);
	}
});

test("everything since the live commit counts, not only the last merge; a file moved out of plugins counts too", () => {
	const d = mkdtempSync(join(tmpdir(), "follow-")), repo = join(d, "work"), home = join(d, "home"); mkdirSync(repo); mkdirSync(home);
	const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const commit = (f, text) => { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), text); git("add", "-A"); git("commit", "-qm", f); return git("rev-parse", "HEAD"); };
	git("init", "-q", "-b", "main"); const live = commit("plugins/a.mjs", "a long enough line to be seen as the same file\n").slice(0, 12);
	const tested = commit("tests/a.test.mjs", "1"); assert.deepEqual(movedFiles(home, live, tested, repo), ["tests/a.test.mjs"]);
	git("mv", "plugins/a.mjs", "tests/a.mjs"); git("commit", "-qm", "moved"); const doc = commit("docs/a.md", "a");
	assert.deepEqual(movedFiles(home, live, doc, repo), ["docs/a.md", "plugins/a.mjs", "tests/a.mjs", "tests/a.test.mjs"]);
	assert.throws(() => movedFiles(home, "000000000000", doc, repo));
});

// The rule names what live code reads; this fails when a plugin or script starts to load other test code.
test("no plugin or script loads test code outside tests/helpers and tests/fixtures", () => {
	const loads = /(?:from|import\(|join\([^)]*|new URL\()\s*["'`][./]*tests\/(?!helpers\/|fixtures\/)[^"'`]+\.mjs/;
	assert.match('import x from "../tests/core/a.mjs"', loads); assert.doesNotMatch('import x from "../tests/helpers/a.mjs"', loads);
	const files = execFileSync("git", ["ls-files", "plugins", "scripts"], { encoding: "utf8" }).split("\n").filter(f => /\.(mjs|js|ts)$/.test(f) && existsSync(f));
	assert.ok(files.length > 50); assert.deepEqual(files.filter(f => loads.test(readFileSync(f, "utf8"))), []);
});
