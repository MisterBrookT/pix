// @area tools @speed pr
// @passes-on-base 2027-01-01: the same checks without phi files; no plugin code changed
// brook 2026-12-30 ("pix knows nothing of phi", PLAN.md steps 10 to 12): "Build pix's own data home and try it, and its rollback, on a
// COPY of the data." One release that is safe to roll back: state is in both places, logs once, folders move with a link left behind.
import "../helpers/hermetic.mjs";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { ownsKey, ownsKind } from "../../plugins/shared/own-keys.ts";

const run = promisify(execFile), url = p => new URL(p, import.meta.url).href, SCRIPT = new URL("../../scripts/own-data.mjs", import.meta.url).pathname;
const IMPORTS = `const db = await import(${JSON.stringify(url("../../plugins/shared/phidb.ts"))}), conf = await import(${JSON.stringify(url("../../plugins/shared/config.ts"))}), homes = await import(${JSON.stringify(url("../../plugins/shared/phi-home.ts"))}), out = x => console.log(JSON.stringify(x));`;
/** A home of its own, with a ~/.phi unless told otherwise. */
function fresh(phi = true) {
	const home = mkdtempSync(join(tmpdir(), "own-")), env = { ...process.env, HOME: home, PHI_HOME: join(home, ".phi"), PIX_HOME: join(home, ".pix"), PI_CODING_AGENT_DIR: join(home, ".pi/agent") };
	delete env.STATE_EVENTS; if (phi) mkdirSync(join(home, ".phi"));
	const old = join(home, ".phi"), own = join(home, ".pix");
	return {
		old, own, env,
		/** Run code in a process of its own, as a session would. */
		pix: async code => { const o = (await run(process.execPath, ["--input-type=module", "-e", IMPORTS + code], { env, timeout: 60_000 })).stdout.trim(); return o ? JSON.parse(o.split("\n").at(-1)) : undefined; },
		script: async (...args) => { try { return { ok: true, text: (await run(process.execPath, [SCRIPT, ...args], { env, timeout: 60_000 })).stdout }; } catch (e) { return { ok: false, text: e.stderr || e.stdout }; } },
		json: path => JSON.parse(readFileSync(join(home, path), "utf8")),
	};
}
const sql = (file, text, ...args) => { const d = new DatabaseSync(file); try { d.exec("PRAGMA busy_timeout=5000"); const s = d.prepare(text); return /^\s*select/i.test(text) ? s.all(...args).map(r => ({ ...r })) : s.run(...args); } finally { d.close(); } };
/** What a version from before this does: it knows phi.db only. */
function oldPix(h) {
	const file = join(h.old, "phi.db"), d = new DatabaseSync(file);
	d.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT, updated INTEGER); CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, at INTEGER, kind TEXT, data TEXT)"); d.close();
	return {
		set: (k, v) => sql(file, "INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), 5), del: k => sql(file, "DELETE FROM kv WHERE key=?", k),
		log: (kind, n, at = Date.now()) => sql(file, "INSERT INTO log(at,kind,data) VALUES(?,?,?)", at, kind, JSON.stringify({ n })), kv: () => sql(file, "SELECT key, value FROM kv ORDER BY key"),
	};
}
const own = h => sql(join(h.own, "pix.db"), "SELECT key, value FROM kv ORDER BY key").map(r => r.key);

test("the first start copies pix's rows and leaves phi's and the claims; a second one changes nothing", async () => {
	const h = fresh(), was = oldPix(h);
	for (const k of ["route", "health-memory", "talk:a", "release-good", "alert-claim:x", "kept:s", "tools"]) was.set(k, { k });
	was.log("route-event", 1); was.log("session-tool", 2);
	const before = was.kv(), read = "out([db.kvGet('route'), db.logRead('route-event').length, db.stateDiffers()])";
	for (let i = 0; i < 2; i++) assert.deepEqual(await h.pix(read), [{ k: "route" }, 1, []]);
	assert.deepEqual(own(h), ["health-memory", "kept:s", "route", "talk:a"]); assert.deepEqual(was.kv(), before, "the old place is untouched");
	assert.deepEqual(sql(join(h.own, "pix.db"), "SELECT kind FROM log").map(r => r.kind), ["route-event"]);
});

test("state is written to both places; a write and a deletion by an older version are picked up", async () => {
	const h = fresh(), was = oldPix(h);
	await h.pix("db.kvSet('fast', 1); db.kvSet('strip', 1); db.kvSet('kept:s', [1])");
	assert.deepEqual(was.kv().map(r => r.key), ["fast", "kept:s", "strip"]); assert.deepEqual(own(h), ["fast", "kept:s", "strip"]);
	was.set("fast", 2); was.del("strip");
	assert.deepEqual(await h.pix("out([db.kvGet('fast'), db.kvGet('strip', 'gone'), db.stateDiffers()])"), [2, "gone", []]);
	assert.deepEqual(own(h), ["fast", "kept:s"]);
	await h.pix("db.kvDel('fast')"); assert.deepEqual([was.kv().map(r => r.key), own(h)], [["kept:s"], ["kept:s"]]);
});

test("a new log row is in one place; reads join both, in time order, none twice, also while an older version writes", async () => {
	const h = fresh(), was = oldPix(h), read = "db.logRead('network-failure').map(r => r.data.n)";
	was.log("network-failure", 1, 1);
	assert.deepEqual(await h.pix(`db.logAdd('network-failure', { n: 2 }, 2); out(${read})`), [1, 2]);
	was.log("network-failure", 3, 3); was.log("network-failure", 0, 0);
	assert.deepEqual(await h.pix(`out(${read})`), [0, 1, 2, 3]);
	assert.equal(sql(join(h.old, "phi.db"), "SELECT count(*) AS n FROM log")[0].n, 3);
});

test("a row the older version adds while this process is open is read at once", async () => {
	const h = fresh(); oldPix(h);
	assert.deepEqual(await h.pix(`db.logAdd('network-failure', { n: 1 }, 1); const { DatabaseSync } = await import("node:sqlite"); const d = new DatabaseSync(${JSON.stringify(join(h.old, "phi.db"))}); d.exec("INSERT INTO log(at,kind,data) VALUES(2,'network-failure','{\\"n\\":2}')"); d.exec("INSERT INTO kv VALUES('fast','7',1)"); out([db.logRead('network-failure').map(r => r.data.n), db.kvGet('fast')])`), [[1, 2], 7]);
});

// lead 2026-12-30, the way back: "accounts, routes, 4u items and alerts must be right". The tryout on the copy found the router's limits missing.
test("a limit the router notes is in both files, read once, so an older version sees it too", async () => {
	const h = fresh(), old = oldPix(h), rows = file => sql(file, "SELECT data FROM log WHERE kind='route-event' ORDER BY id").map(r => JSON.parse(r.data).n);
	old.log("route-event", 1, 1000);
	// While this process is open an older version adds 2 (and a row of another kind), then this one adds 3, then the older one 4.
	const seen = await h.pix(`const { DatabaseSync } = await import("node:sqlite"); db.open(); const o = new DatabaseSync(${JSON.stringify(join(h.old, "phi.db"))}), add = (kind, n) => o.prepare("INSERT INTO log(at,kind,data) VALUES(?,?,?)").run(n * 1000, kind, JSON.stringify({ n }));
		add("route-event", 2); add("network-failure", 9); db.logAdd("route-event", { n: 3 }, 3000); add("route-event", 4); out([db.logRead("route-event").map(r => r.data.n), db.logRead("network-failure").map(r => r.data.n)]);`);
	assert.deepEqual(seen, [[1, 2, 3, 4], [9]]);
	assert.deepEqual(rows(join(h.old, "phi.db")), [1, 2, 3, 4], "the older version sees 3");
	assert.deepEqual(await h.pix(`db.open(); out(db.logRead("route-event").map(r => r.data.n));`), [1, 2, 3, 4]); assert.deepEqual(rows(join(h.own, "pix.db")), [1, 2, 3, 4]);
});

// lead 2026-12-30: "check every other log kind ... does any code of the previous release read it to DECIDE something ... If yes, write it to both too, read once."
test("the kinds an older version decides by are in both files: limits, process memory, saved health views; the rest only in the new one", async () => {
	const h = fresh(); oldPix(h);
	const kinds = ["route-event", "proc-usage", "health-view/dev", "agy-request", "cache-event", "health", "network-failure", "thinking-retry"];
	assert.deepEqual(await h.pix(`const kinds = ${JSON.stringify(kinds)}; for (const n of [1, 2]) for (const k of kinds) db.logAdd(k, { n }); out(kinds.map(k => db.logRead(k).length));`), kinds.map(() => 2));
	assert.deepEqual(sql(join(h.old, "phi.db"), "SELECT DISTINCT kind FROM log ORDER BY kind").map(r => r.kind), ["health-view/dev", "proc-usage", "route-event"]);
	// Only the last views are kept, in both.
	assert.deepEqual(await h.pix(`for (const n of [3, 4]) db.logAdd("health-view/dev", { n }); db.logKeep("health-view/dev", 3); out(db.logRead("health-view/dev").map(r => r.data.n));`), [2, 3, 4]);
	for (const f of [join(h.old, "phi.db"), join(h.own, "pix.db")]) assert.equal(sql(f, "SELECT count(*) AS n FROM log WHERE kind='health-view/dev'")[0].n, 3, f);
});

test("8 processes at the first start: each row once, all writes kept, both places equal", async () => {
	const h = fresh(), was = oldPix(h);
	for (let i = 0; i < 200; i++) { was.set(`talk:${i}`, i); was.log("cache-event", i); }
	await Promise.all(Array.from({ length: 8 }, (_, i) => h.pix(`for (let n = 0; n < 20; n++) { db.kvSet('talk:p${i}-' + n, n); db.logAdd('cache-event', { n: '${i}-' + n }); }`)));
	assert.deepEqual(await h.pix("const rows = db.logRead('cache-event').map(r => String(r.data.n)); out([rows.length, new Set(rows).size, db.stateDiffers()])"), [360, 360, []]);
	assert.equal(own(h).length, 360);
});

test("killed in the middle of the copy: the next start does it whole", async () => {
	const h = fresh(), was = oldPix(h);
	for (let i = 0; i < 20_000; i++) if (i < 50) was.set(`talk:${i}`, i);
	{ const d = new DatabaseSync(join(h.old, "phi.db")); d.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<150000) INSERT INTO log(at,kind,data) SELECT i, 'cache-event', '{\"n\":1}' FROM n"); d.close(); }
	const p = spawn(process.execPath, ["--input-type=module", "-e", `${IMPORTS} console.log("start"); db.open();`], { env: h.env, stdio: ["ignore", "pipe", "ignore"] });
	await new Promise(done => p.stdout.once("data", done)); const over = new Promise(done => p.once("exit", done));
	setTimeout(() => p.kill("SIGKILL"), 60); await over;
	assert.deepEqual(await h.pix("out([db.logRead('cache-event').length, db.stateDiffers()])"), [150_000, []]);
	assert.equal(sql(join(h.own, "pix.db"), "SELECT count(*) AS n FROM log")[0].n, 150_000);
});

// PLAN step 13: a version from before it claims in phi.db alone, one from after step 14 in pix.db alone. This one keeps out both, and is kept out by both.
test("a claim holds in both files: against an older version, a later one, and 8 processes at once", async () => {
	const h = fresh(), was = oldPix(h), claim = k => h.pix(`out(db.claimOnce(${JSON.stringify(k)}, 5))`);
	was.set("alert-claim:old", 1); await h.pix("db.open()"); sql(join(h.own, "pix.db"), "INSERT INTO kv VALUES('alert-claim:later','1',5)");
	assert.deepEqual([await claim("alert-claim:old"), await claim("alert-claim:later"), await claim("alert-claim:new"), await claim("alert-claim:new")], [false, false, true, false]);
	const has = f => sql(f, "SELECT key FROM kv WHERE key LIKE 'alert-claim:%' ORDER BY key").map(r => r.key.slice(12));
	assert.deepEqual([has(join(h.old, "phi.db")), has(join(h.own, "pix.db"))], [["later", "new", "old"], ["later", "new", "old"]]);
	assert.equal((await Promise.all(Array.from({ length: 8 }, () => claim("alert-claim:many")))).filter(Boolean).length, 1);
	const alone = fresh(false); assert.deepEqual(await alone.pix("out([db.claimOnce('alert-claim:a'), db.claimOnce('alert-claim:a')])"), [true, false]); assert.equal(existsSync(alone.old), false);
});

test("after the switch, messages an older session keeps are read, and do not make pix read ~/.phi again", async () => {
	const h = fresh(), was = oldPix(h); was.set("kept:early", [1]); was.set("fast", 1);
	await h.pix("db.open()"); sql(join(h.own, "pix.db"), "DELETE FROM kv WHERE key LIKE 'kept:%'"); // as the versions before left it
	sql(join(h.own, "pix.db"), "INSERT INTO kv VALUES('moved','true',1)");
	was.set("kept:late", [2]); sql(join(h.old, "phi.db"), "UPDATE kv SET updated=? WHERE key='kept:late'", Date.now());
	assert.deepEqual(await h.pix("out([db.kvGet('kept:early'), db.kvGet('kept:late'), db.stateMoved(), db.fellBack(), db.stateDiffers()])"), [[1], [2], true, false, []]);
	await h.pix("db.kvSet('kept:late', [2, 3])"); assert.deepEqual([await h.pix("out(db.kvGet('kept:late'))"), was.kv().find(r => r.key === "kept:late").value], [[2, 3], "[2,3]"]);
	await h.pix("db.kvDel('kept:late'); db.kvDel('kept:early')"); assert.deepEqual(await h.pix("out([db.kvGet('kept:late', 0), db.kvGet('kept:early', 0)])"), [0, 0]);
});

test("the health worker's lock is held in both homes, and either one held elsewhere keeps it out", async () => {
	const h = fresh(), take = `const { takeLock } = await import(${JSON.stringify(url("../../plugins/health/child.ts"))}); const l = takeLock("health-try");`;
	const free = dir => { const d = new DatabaseSync(join(dir, "health-try.lock.db")); try { d.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE"); return true; } catch { return false; } finally { d.close(); } };
	assert.equal(await h.pix(`${take} out(!!l); l.close();`), true);
	for (const dir of [h.old, h.own]) {
		const d = new DatabaseSync(join(dir, "health-try.lock.db")); d.exec("BEGIN EXCLUSIVE");
		assert.equal(await h.pix(`${take} out(!!l);`), false, dir); d.close();
	}
	const p = spawn(process.execPath, ["--input-type=module", "-e", `${IMPORTS} ${take} console.log("held"); setInterval(() => {}, 1000);`], { env: h.env, stdio: ["ignore", "pipe", "ignore"] });
	await new Promise(done => p.stdout.once("data", done)); assert.deepEqual([free(h.old), free(h.own)], [false, false]);
	const over = new Promise(done => p.once("exit", done)); p.kill("SIGKILL"); await over; assert.deepEqual([free(h.old), free(h.own)], [true, true]);
});

test("with the marker pix.db is read, and phi.db is still written for a version that comes back", async () => {
	const h = fresh(), was = oldPix(h); was.set("fast", 1); await h.pix("db.open()");
	sql(join(h.own, "pix.db"), "INSERT INTO kv VALUES('moved','true',1)"); sql(join(h.old, "phi.db"), "UPDATE kv SET value='0', updated=1 WHERE key='fast'");
	assert.equal(await h.pix("out(db.kvGet('fast'))"), 1);
	await h.pix("db.kvSet('fast', 3)"); assert.deepEqual(was.kv(), [{ key: "fast", value: "3" }]);
});

test("without a ~/.phi everything is in ~/.pix, and nothing makes a ~/.phi", async () => {
	const h = fresh(false);
	assert.deepEqual(await h.pix(`db.kvSet('fast', 1); db.kvSet('kept:s', 2); db.logAdd('route-event', { n: 1 }); conf.writeAccounts([{ id: 'a' }]);
		out([db.kvGet('fast'), db.kvGet('kept:s'), db.logRead('route-event').length, conf.readConfig().accounts.map(a => a.id), homes.lockHomes().join() === ${JSON.stringify(h.own)}, homes.ownFolder('boards') === ${JSON.stringify(join(h.own, "boards"))}])`), [1, 2, 1, ["a"], true, true]);
	assert.equal(existsSync(h.old), false);
	assert.deepEqual(readdirSync(h.own).filter(f => !f.startsWith("pix.db")), ["config.json"]);
});

test("a PHI_HOME asked for by name that is not there yet is made, and used as phi's home", async () => {
	const h = fresh(false), named = join(h.own, "../named"); h.env.PHI_HOME = named;
	assert.deepEqual(await h.pix("db.kvSet('fast', 1); db.kvSet('kept:s', 2); out([db.kvGet('fast'), db.kvGet('kept:s'), db.stateDiffers()])"), [1, 2, []]);
	assert.ok(existsSync(join(named, "phi.db")) && existsSync(join(h.own, "pix.db"))); assert.equal(existsSync(h.old), false);
});

const settings = (h, home, x) => writeFileSync(join(h[home], "config.json"), JSON.stringify(x));
test("settings: pix's keys are copied, phi's are not, and an edit or an older version's write in the file we read follows", async () => {
	const h = fresh(); settings(h, "old", { accounts: [{ id: "a" }], remote: { port: 1 }, knobs: { ui: {}, jobs: { heavySlots: 2 } } });
	const read = "conf.readConfig(); out([conf.readConfig().accounts.map(a => a.id), conf.configEdited() ?? ''])";
	assert.deepEqual(await h.pix(read), [["a"], ""]);
	const { copied, ...copy } = h.json(".pix/config.json"); assert.ok(copied); assert.deepEqual(copy, { accounts: [{ id: "a" }], knobs: { jobs: { heavySlots: 2 } } });
	settings(h, "old", { accounts: [{ id: "b" }], remote: { port: 1 } });
	assert.deepEqual(await h.pix(read), [["b"], ""]); assert.deepEqual(h.json(".pix/config.json").accounts, [{ id: "b" }]); assert.equal(h.json(".pix/config.json").knobs, undefined);
	await h.pix("conf.writeAccounts([{ id: 'c' }])");
	for (const f of [".phi", ".pix"]) assert.deepEqual(h.json(`${f}/config.json`).accounts.map(a => a.id), ["c"]);
	assert.deepEqual(h.json(".phi/config.json").remote, { port: 1 });
});

test("settings: a hand edit in the file nobody reads is named with the right file and never overwritten", async () => {
	const h = fresh(); settings(h, "old", { accounts: [{ id: "a" }] }); await h.pix("conf.readConfig()");
	settings(h, "own", { ...h.json(".pix/config.json"), accounts: [{ id: "mine" }] });
	const said = await h.pix("conf.writeAccounts([{ id: 'b' }]); out(conf.configEdited())");
	assert.match(said, /^accounts differs in \S+\.pix\/config\.json, .*\.phi\/config\.json/); assert.deepEqual(h.json(".pix/config.json").accounts, [{ id: "mine" }]);
	// The other way round once the marker is set.
	const g = fresh(); settings(g, "old", { accounts: [{ id: "a" }], remote: {} }); await g.pix("conf.readConfig()");
	settings(g, "own", { ...g.json(".pix/config.json"), moved: true, accounts: [{ id: "new" }] });
	assert.deepEqual(await g.pix("out([conf.readConfig().accounts[0].id, conf.configEdited() ?? ''])"), ["new", ""]);
	assert.deepEqual(g.json(".phi/config.json"), { remote: {}, accounts: [{ id: "new" }] }, "a right edit goes to the old file too");
	settings(g, "old", { accounts: [{ id: "wrong" }], remote: {} });
	assert.match(await g.pix("conf.readConfig(); out(conf.configEdited())"), /^accounts differs in \S+\.phi\/config\.json/); assert.equal(g.json(".phi/config.json").accounts[0].id, "wrong");
});

const DAEMON = join(import.meta.dirname, "../../plugins/foryou/db.ts");
// A connection from before the first swap ("kept") and a new one every turn. Every error is counted by connection and step; an open that
// failed is tried once more.
const WRITER = `const { DatabaseSync } = await import("node:sqlite"); const file = process.argv[2]; let saved = 0, stop = false; const errors = {}; process.on("SIGTERM", () => { stop = true; });
	const step = (name, f) => { try { return f(); } catch (e) { const k = name + " " + (e.errcode ?? e.message); errors[k] = (errors[k] ?? 0) + 1; throw e; } };
	const open = who => step(who + " open", () => { const d = new DatabaseSync(file); try { d.exec("PRAGMA busy_timeout=8000"); d.prepare("SELECT count(*) FROM sqlite_master").get(); return d; } catch (e) { d.close(); throw e; } });
	const use = (who, d) => { try { step(who + " read", () => d.prepare("SELECT count(*) FROM items").get()); step(who + " write", () => { d.exec("BEGIN IMMEDIATE"); d.exec("INSERT INTO items VALUES(1)"); }); step(who + " commit", () => d.exec("COMMIT")); saved++; } catch { try { d.exec("ROLLBACK"); } catch {} } };
	const kept = open("kept"); use("kept", kept); console.log("ready");
	while (!stop) { use("kept", kept); let d; try { d = open("new"); } catch { try { d = open("again"); } catch {} } if (d) { use("new", d); d.close(); } await new Promise(r => setTimeout(r, 1)); }
	kept.close(); console.log(JSON.stringify({ saved, errors }));`;
/** `n` writers on one foryou.db; end() -> what each saved and every error. */
async function writers(h, n) {
	const db = join(h.old, "proactive/foryou.db"), code = join(h.old, "writer.mjs"); mkdirSync(join(h.old, "proactive")); writeFileSync(code, WRITER);
	{ const d = new DatabaseSync(db); d.exec("PRAGMA journal_mode=WAL; CREATE TABLE items(n)"); d.close(); }
	const all = Array.from({ length: n }, () => { const p = spawn(process.execPath, [code, db], { stdio: ["ignore", "pipe", "inherit"] }); let text = ""; p.stdout.on("data", d => { text += d; }); return { p, ready: new Promise(r => p.stdout.once("data", r)), end: new Promise(r => p.once("close", () => r(JSON.parse(text.trim().split("\n").at(-1))))) }; });
	await Promise.all(all.map(w => w.ready));
	return { db, end: () => { for (const w of all) w.p.kill("SIGTERM"); return Promise.all(all.map(w => w.end)); } };
}
test("a folder moves and comes back while 4 processes write its database: open connections see nothing, only an open can fail, and once", async () => {
	const h = fresh(); mkdirSync(join(h.own, "proactive"), { recursive: true }); writeFileSync(join(h.own, "proactive/daemon.log"), "");
	const w = await writers(h, 4), inode = lstatSync(w.db).ino, folder = lstatSync(join(h.old, "proactive")).ino, m = `const s = await import(${JSON.stringify(SCRIPT)});`;
	for (const [what, real, linked] of [["move", h.own, h.old], ["back", h.old, h.own], ["move", h.own, h.old]]) {
		await h.pix(`${m} out(s.${what}("proactive"))`);
		assert.equal(lstatSync(join(real, "proactive")).ino, folder); assert.equal(readlinkSync(join(linked, "proactive")), join(real, "proactive"));
		assert.match(await h.pix(`${m} out(s.${what}("proactive"))`), /nothing to do/, "twice changes nothing");
	}
	const ends = await w.end();
	for (const k of ends.flatMap(e => Object.keys(e.errors))) assert.match(k, /^new open (1802|14)$/, "no read, write or commit failed, no open connection, no second open");
	for (const at of [h.old, h.own]) {
		const file = join(at, "proactive/foryou.db"); assert.equal(lstatSync(file).ino, inode);
		assert.equal(sql(file, "SELECT count(*) AS n FROM items")[0].n, ends.reduce((n, e) => n + e.saved, 0)); assert.equal(sql(file, "SELECT * FROM pragma_quick_check")[0].quick_check, "ok");
	}
	assert.equal(readdirSync(h.own).filter(f => f.startsWith("proactive.before-")).length, 1, "the leftover log is set aside");
});

test("4u's open is tried again after an I/O error, and after no other error", async () => {
	// The first statement finds the folder gone: SQLite's own error 1802. The folder is back for the next try.
	const code = (h, fail) => `const { DatabaseSync } = await import("node:sqlite"), fs = await import("node:fs"); const dir = ${JSON.stringify(join(h.old, "proactive"))}, exec = DatabaseSync.prototype.exec, seen = []; let n = 0;
		DatabaseSync.prototype.exec = function (s) { if (n++) return exec.call(this, s); try { ${fail} } catch (e) { seen.push(e.errcode); throw e; } };
		const store = await import(${JSON.stringify(DAEMON)}); let error = 0; try { store.db(dir).prepare("SELECT count(*) FROM items").get(); } catch (e) { error = e.errcode; } out([seen, error]);`;
	const h = fresh(); mkdirSync(join(h.old, "proactive"));
	assert.deepEqual(await h.pix(code(h, `fs.renameSync(dir, dir + "-x"); try { exec.call(this, s); } finally { fs.renameSync(dir + "-x", dir); }`)), [[1802], 0]);
	const g = fresh(); mkdirSync(join(g.old, "proactive"));
	assert.deepEqual(await g.pix(code(g, `exec.call(this, "SELECT * FROM nothing");`)), [[1], 1]);
});
// lead 2026-12-30: "also retry error 14 (SQLITE_CANTOPEN), in foryou/db.ts only, same waits, same limit of about 1 s".
test("4u's open is tried again when the file cannot be opened (14), for about 1 s, then the error is thrown", async () => {
	// A folder at the file's path gives SQLite's own error 14. `gone`: after how many waits it is taken away.
	const code = (h, gone) => `const fs = await import("node:fs"), dir = ${JSON.stringify(join(h.old, "proactive"))}, waits = [], wait = Atomics.wait; fs.mkdirSync(dir + "/foryou.db", { recursive: true });
		Atomics.wait = (a, i, v, ms) => { waits.push(ms); if (waits.length === ${gone}) fs.rmdirSync(dir + "/foryou.db"); return wait(a, i, v, 1); };
		const store = await import(${JSON.stringify(DAEMON)}); let error = 0; try { store.db(dir).prepare("SELECT count(*) FROM items").get(); } catch (e) { error = e.errcode; } out([waits, error]);`;
	const h = fresh(); assert.deepEqual(await h.pix(code(h, 2)), [[20, 80], 0]);
	const g = fresh(); assert.deepEqual(await g.pix(code(g, 99)), [[20, 80, 200, 300, 400], 14]);
});

test("move proactive: refuses while the daemon runs or somebody writes; then checks rows and that all have one file open", async () => {
	const h = fresh(), db = join(h.old, "proactive/foryou.db"), code = join(h.old, "plugins/foryou/daemon.ts"); mkdirSync(join(h.old, "proactive")); mkdirSync(join(h.old, "plugins/foryou"), { recursive: true });
	{ const d = new DatabaseSync(db); d.exec("PRAGMA journal_mode=WAL; CREATE TABLE items(n); INSERT INTO items VALUES(1),(2)"); d.close(); }
	writeFileSync(code, `import { DatabaseSync } from "node:sqlite"; const d = new DatabaseSync(process.argv[2]); d.prepare("SELECT * FROM items").all(); console.log("ready"); setTimeout(() => d.close(), 60_000);`);
	const p = spawn(process.execPath, [code, db], { stdio: ["ignore", "pipe", "inherit"] }), over = new Promise(r => p.once("exit", r)); await new Promise(r => p.stdout.once("data", r));
	const still = () => assert.ok(lstatSync(join(h.old, "proactive")).isDirectory(), "nothing moved");
	const r = await h.script("move", "proactive"); assert.equal(r.ok, false); assert.match(r.text, new RegExp(`daemon runs \\(pid ${p.pid}\\)`)); still(); p.kill(); await over;
	const d = new DatabaseSync(db); d.exec("BEGIN IMMEDIATE; INSERT INTO items VALUES(3)");
	const busy = await h.script("move", "proactive"); assert.equal(busy.ok, false); assert.match(busy.text, /is writing to foryou\.db/); still(); d.exec("COMMIT");
	const ok = await h.script("move", "proactive"); assert.ok(ok.ok, ok.text); assert.match(ok.text, /"items":3/); assert.match(ok.text, /quick_check: ok/); assert.match(ok.text, /processes have it open, all the same file/);
	d.exec("INSERT INTO items VALUES(4)"); d.close(); assert.equal(sql(join(h.own, "proactive/foryou.db"), "SELECT count(*) AS n FROM items")[0].n, 4, "the open connection goes on");
	assert.ok((await h.script("back", "proactive")).ok); still();
});

test("a folder does not move onto data, or when it is another link", async () => {
	const h = fresh(); mkdirSync(join(h.old, "boards")); mkdirSync(join(h.own, "boards"), { recursive: true }); writeFileSync(join(h.own, "boards/x.json"), "{}");
	const r = await h.script("move", "boards"); assert.equal(r.ok, false); assert.match(r.text, /holds data already/); assert.ok(lstatSync(join(h.old, "boards")).isDirectory());
	assert.equal((await h.script("back", "artifacts/images")).ok, false); assert.equal((await h.script("move", "etc")).ok, false);
});

test("history.db: copied whole once, and used from then on", async () => {
	const h = fresh(), ask = `const i = await import(${JSON.stringify(url("../../plugins/shared/index-db.ts"))}); out(i.historyDb())`, old = join(h.old, "history.db");
	{ const d = new DatabaseSync(old); d.exec("PRAGMA journal_mode=WAL; CREATE TABLE docs(a); INSERT INTO docs VALUES(1),(2)"); d.close(); }
	assert.equal(await h.pix(ask), old);
	assert.match((await h.script("history")).text, /docs 2/); assert.equal(await h.pix(ask), join(h.own, "history.db"));
	assert.match((await h.script("history")).text, /nothing to do/); assert.deepEqual(readdirSync(h.own).filter(f => f.includes("tmp")), []);
});

test("events: pix writes in its own folder and reads both; a line in both counts once", async () => {
	const h = fresh(), code = `const e = await import(${JSON.stringify(url("../../plugins/shared/event-log.ts"))});`, at = join(h.env.HOME, process.platform === "darwin" ? ".phi/state/events" : ".cache/mlkit/events", "loop");
	await h.pix(`${code} e.emit("loop", "x", "note", { ts: 2 })`);
	const line = readFileSync(join(h.own, "state/events", "loop", "x.jsonl"), "utf8"); mkdirSync(at, { recursive: true });
	writeFileSync(join(at, "x.jsonl"), line + JSON.stringify({ v: 1, ts: 1, id: "old", event: "note" }) + "\n"); writeFileSync(join(at, "y.jsonl"), "");
	assert.deepEqual(await h.pix(`${code} out([e.read("loop", "x").map(r => r.ts), e.subjects("loop")])`), [[1, 2], ["x", "y"]]);
});

// PLAN step 12b, lead 2026-12-30: "12b as its own commit, not in release C".
/** The switch as the script does it; `listed`: package.json names the account functions phi needs. */
const flip = (h, what = "readNew", listed = true) => h.pix(`const s = await import(${JSON.stringify(SCRIPT)}); let r; try { r = await s.${what}(${listed ? "{ listed: true }" : "{ listed: false }"}); } catch (e) { r = "refused: " + e.message; } out(r);`);
test("switch: pix reads ~/.pix and still writes both; unswitch goes back with nothing lost", async () => {
	const h = fresh(), was = oldPix(h); was.set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }], remote: { x: 1 } });
	assert.match(await flip(h), /reads ~\/\.pix/); assert.match(await flip(h), /nothing to do/);
	assert.equal(h.json(".pix/config.json").moved, true); assert.equal(h.json(".phi/config.json").moved, undefined);
	assert.deepEqual(await h.pix("out([db.kvGet('fast'), db.stateDiffers(), homes.settingsHome()])"), [1, [], h.own]);
	await h.pix("db.kvSet('strip', 5); conf.writeAccounts([{ id: 'a' }, { id: 'b' }]); db.logAdd('health', { n: 1 })");
	assert.deepEqual(h.json(".phi/config.json").accounts.map(a => a.id), ["a", "b"], "the old file follows");
	assert.match(await flip(h, "readOld"), /reads ~\/\.phi/); assert.match(await flip(h, "readOld"), /nothing to do/);
	assert.deepEqual(was.kv(), [{ key: "fast", value: "1" }, { key: "strip", value: "5" }], "what pix read is what the older version finds");
	assert.deepEqual(await h.pix("out([db.kvGet('fast'), db.kvGet('strip'), conf.readConfig().accounts.length, db.stateDiffers(), conf.configDiffers(), homes.settingsHome()])"), [1, 5, 2, [], [], h.old]);
	assert.equal(h.json(".pix/config.json").moved, undefined);
});
test("switch refuses: phi would write accounts itself, a hand edit differs, or an older pix still runs", async () => {
	const h = fresh(); oldPix(h).set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }] }); await h.pix("conf.readConfig(); db.open()");
	assert.match(await flip(h, "readNew", false), /refused: .*accountList/);
	settings(h, "own", { ...h.json(".pix/config.json"), accounts: [{ id: "mine" }] }); assert.match(await flip(h), /refused: .*accounts/);
	settings(h, "own", { ...h.json(".pix/config.json"), accounts: [{ id: "a" }] });
	// A session whose release does not know pix.db, by its own record; then a process that has phi.db open and not pix.db.
	const code = join(h.old, "older"); mkdirSync(join(h.own, "run"), { recursive: true }); mkdirSync(code);
	const p = spawn(process.execPath, ["-e", `const { DatabaseSync } = require("node:sqlite"); const d = new DatabaseSync(${JSON.stringify(join(h.old, "phi.db"))}); d.prepare("SELECT 1 FROM kv").all(); console.log("ready"); setTimeout(() => d.close(), 60_000);`], { stdio: ["ignore", "pipe", "inherit"] }), over = new Promise(r => p.once("exit", r));
	await new Promise(r => p.stdout.once("data", r));
	assert.match(await flip(h), new RegExp(`refused: .*pid ${p.pid}`));
	p.kill(); await over;
	const q = spawn("sleep", ["60"]), gone = new Promise(r => q.once("exit", r)); writeFileSync(join(h.own, "run", `${q.pid}.json`), JSON.stringify({ pid: q.pid, root: code, name: "old-one", loadedAt: Date.now() }));
	assert.match(await flip(h), /refused: .*old-one/); assert.equal(h.json(".pix/config.json").moved, undefined);
	q.kill(); await gone; assert.match(await flip(h), /reads ~\/\.pix/);
});
test("switch: phi's server may have only phi.db open when it started after ~/.pix/live last changed, not before", async () => {
	const h = fresh(); oldPix(h).set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }] });
	const hub = join(h.old, "releases/x/hub-service.mjs"), live = join(h.own, "live"); mkdirSync(dirname(hub), { recursive: true }); mkdirSync(h.own, { recursive: true });
	writeFileSync(hub, `import { DatabaseSync } from "node:sqlite"; const d = new DatabaseSync(${JSON.stringify(join(h.old, "phi.db"))}); d.prepare("SELECT 1 FROM kv").all(); console.log("ready"); setTimeout(() => d.close(), 60_000);`);
	symlinkSync(join(dirname(SCRIPT), ".."), live);
	const p = spawn(process.execPath, [hub], { stdio: ["ignore", "pipe", "ignore"] }), over = new Promise(r => p.once("exit", r)); await new Promise(r => p.stdout.once("data", r));
	try {
		const at = s => lutimesSync(live, Date.now() / 1000 + s, Date.now() / 1000 + s);
		at(60); assert.match(await flip(h), new RegExp(`refused: .*pid ${p.pid}`));
		at(-60); assert.match(await flip(h), /reads ~\/\.pix/);
	} finally { p.kill(); await over; }
});
// lead 2026-12-30: "a release can be rolled back without anyone running `unswitch` first ... changes made in between (accounts, routes, session parents) are lost silently."
test("an older pix ran after the switch without unswitch: the next pix takes its changes and says so", async () => {
	const h = fresh(), was = oldPix(h); was.set("route", "a"); was.set("session-parents", { x: "p" }); was.set("strip", 1); settings(h, "old", { accounts: [{ id: "a" }], remote: { x: 1 } });
	await flip(h); await h.pix("db.kvSet('fast', 7)");
	settings(h, "old", { ...h.json(".phi/config.json"), accounts: [{ id: "a" }, { id: "b" }] }); // what 53d68af6 does: phi's side alone
	const later = (k, v) => sql(join(h.old, "phi.db"), "INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), Date.now() + 5);
	later("route", "b"); later("session-parents", { x: "q" }); sql(join(h.old, "phi.db"), "DELETE FROM kv WHERE key='strip'");
	await new Promise(r => setTimeout(r, 20));
	const first = await h.pix("out(conf.readConfig().accounts.map(a => a.id))"); assert.deepEqual(first, ["a", "b"], "also when the settings are read before the state");
	const all = "out([db.kvGet('route'), db.kvGet('session-parents'), db.kvGet('strip', null), db.kvGet('fast'), conf.readConfig().accounts.map(a => a.id), homes.settingsHome(), !!db.fellBack()])";
	assert.deepEqual(await h.pix(all), ["b", { x: "q" }, null, 7, ["a", "b"], h.old, true]);
	assert.deepEqual(await h.pix("conf.readConfig(); out([db.stateDiffers(), conf.configDiffers()])"), [[], []]);
	assert.match(await flip(h), /reads ~\/\.pix/); assert.deepEqual(await h.pix(all), ["b", { x: "q" }, null, 7, ["a", "b"], h.own, false]);
});
test("an older pix writes while a process of the new one runs: that one reads the newer row at once", async () => {
	const h = fresh(), was = oldPix(h); was.set("route", "a"); await flip(h);
	const row = "const { DatabaseSync } = await import('node:sqlite'); const d = new DatabaseSync(" + JSON.stringify(join(h.old, "phi.db")) + "); d.prepare(\"UPDATE kv SET value='\\\"b\\\"', updated=? WHERE key='route'\").run(Date.now() + 5); d.close();";
	assert.deepEqual(await h.pix(`const a = db.kvGet('route'); ${row} out([a, db.kvGet('route')])`), ["a", "b"]);
});
test("switch: only an account changed in the old file is named, not taken and not overwritten", async () => {
	const h = fresh(); oldPix(h).set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }] }); await flip(h);
	settings(h, "old", { ...h.json(".phi/config.json"), accounts: [{ id: "a" }, { id: "b" }] });
	assert.match(await h.pix("conf.readConfig(); out(conf.configEdited())"), /^accounts differs in \S+\.phi\/config\.json/); assert.equal(h.json(".phi/config.json").accounts.length, 2);
});
test("switch: models.yaml is one file for every version, so the roles stay", async () => {
	const h = fresh(); oldPix(h).set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }] }); writeFileSync(join(h.old, "models.yaml"), "worker:\n  - pi-codex/gpt-6.2-sol\n");
	const read = `const r = await import(${JSON.stringify(url("../../plugins/shared/role-models.ts"))}); out(r.roleModelsFile());`;
	assert.equal(await h.pix(read), join(h.old, "models.yaml")); await flip(h); assert.equal(await h.pix(read), join(h.old, "models.yaml"));
});
test("after the switch, what phi itself writes in phi.db is still seen: when brook last wrote, who opened a PR, the talk list", async () => {
	const h = fresh(), was = oldPix(h); was.set("brook-last-message", 1); await flip(h);
	const phi = (k, v) => sql(join(h.old, "phi.db"), "INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), Date.now() + 1000);
	phi("brook-last-message", 2); phi("pr-owner:o/r#1", "s"); phi("talk:S1", { on: true });
	assert.deepEqual(await h.pix("out([db.kvGet('brook-last-message'), db.kvGet('pr-owner:o/r#1'), db.kvGet('talk:S1'), db.stateDiffers()])"), [2, "s", { on: true }, []]);
	assert.match(await flip(h, "readOld"), /reads/); assert.deepEqual(await h.pix("out([db.kvGet('brook-last-message'), db.kvGet('pr-owner:o/r#1'), db.stateDiffers()])"), [2, "s", []]);
});

// PLAN step 14: "stop writing the old places", and the way back.
const phiRows = h => JSON.stringify(["kv", "log", "usage"].map(t => sql(join(h.old, "phi.db"), `SELECT * FROM ${t} ORDER BY 1, 2`)));
const only = async (h, was = oldPix(h)) => { was.set("fast", 1); was.set("strip", 1); settings(h, "old", { accounts: [{ id: "a" }], remote: { x: 1 } }); await flip(h); await h.pix("db.usageAdd('/x', '2026-12-30')"); assert.match(await flip(h, "stopOld"), /writes only ~\/\.pix/); };
const WORK = `db.kvSet('fast', 2); db.kvDel('strip'); db.kvSet('desk', 'd'); db.kvSet('brook-last-message', 1); db.logAdd('route-event', { n: 1 }); db.logAdd('health', { n: 2 }); db.usageAdd('/x', '2026-12-30');
	const first = db.claimOnce('alert-claim:n'), again = db.claimOnce('alert-claim:n'); conf.writeAccounts([{ id: 'a' }, { id: 'b' }]);`;
test("stop-old: nothing of pix's is written in ~/.phi any more, and pix reads all of it", async () => {
	const h = fresh(); await only(h); assert.match(await flip(h, "stopOld"), /nothing to do/);
	const rows = phiRows(h), file = readFileSync(join(h.old, "config.json"), "utf8"), names = readdirSync(h.old).sort();
	assert.deepEqual(await h.pix(`${WORK} out([first, again])`), [true, false]);
	assert.deepEqual(await h.pix("out([db.kvGet('fast'), db.kvGet('strip', null), db.kvGet('desk'), db.logRead('route-event').length, db.logRead('health').length, db.usageSince('2026-12-01'), conf.readConfig().accounts.length, db.stateDiffers(), conf.configDiffers(), !!db.fellBack(), homes.lockHomes()])"),
		[2, null, "d", 1, 1, [{ name: "/x", count: 2 }], 2, [], [], false, [h.own]], "a deleted key does not come back from the old file");
	await h.pix("db.prune(); db.logKeep('route-event', 1)");
	assert.equal(phiRows(h), rows); assert.equal(readFileSync(join(h.old, "config.json"), "utf8"), file); assert.deepEqual(readdirSync(h.old).sort(), names);
});
test("stop-old: what phi writes itself is still seen, deleted when pix is done with it, and a claim it holds counts", async () => {
	const h = fresh(); await only(h);
	const phi = (k, v) => sql(join(h.old, "phi.db"), "INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), Date.now() + 1000);
	phi("brook-last-message", 9); phi("talk:S", { on: true }); phi("alert-claim:old", 1); sql(join(h.old, "phi.db"), "INSERT INTO log(at,kind,data) VALUES(?,?,?)", Date.now(), "health", "{}");
	assert.deepEqual(await h.pix("out([db.kvGet('brook-last-message'), db.kvGet('talk:S'), db.claimOnce('alert-claim:old'), db.logRead('health').length])"), [9, { on: true }, false, 1]);
	assert.deepEqual(await h.pix("db.kvDel('talk:S'); out([db.kvGet('talk:S', null), db.logRead('health').length])"), [null, 1]);
});
test("write-old: the older version finds all that was written since, sends no alert again, and both are written", async () => {
	const h = fresh(), was = oldPix(h); await only(h, was); await h.pix(WORK);
	assert.match(await flip(h, "writeOld"), /has all of pix's data again/); assert.match(await flip(h, "writeOld"), /nothing to do/);
	const kv = Object.fromEntries(was.kv().map(r => [r.key, r.value]));
	assert.deepEqual([kv.fast, kv.strip, kv.desk, kv["alert-claim:n"]], ["2", undefined, '"d"', "1"]); assert.equal(h.json(".phi/config.json").accounts.length, 2); assert.equal(h.json(".phi/config.json").only, undefined);
	assert.deepEqual(sql(join(h.old, "phi.db"), "SELECT count(*) n FROM log WHERE kind='route-event'"), [{ n: 1 }]); assert.deepEqual(sql(join(h.old, "phi.db"), "SELECT count FROM usage WHERE name='/x'"), [{ count: 2 }]);
	assert.deepEqual(await h.pix("db.kvSet('fast', 3); out([db.logRead('route-event').length, db.stateDiffers(), conf.configDiffers(), !!db.fellBack(), homes.lockHomes()])"), [1, [], [], false, [h.old, h.own]]);
	assert.equal(was.kv().find(r => r.key === "fast").value, "3");
	await flip(h, "stopOld"); await h.pix("db.kvSet('fast', 4)"); assert.match(await flip(h, "readOld"), /reads ~\/\.phi/); assert.equal(was.kv().find(r => r.key === "fast").value, "4", "unswitch copies too");
});
test("stop-old refuses: pix still reads ~/.phi, or a session runs a version that does not know the mark", async () => {
	const h = fresh(); oldPix(h).set("fast", 1); settings(h, "old", { accounts: [{ id: "a" }] }); await h.pix("conf.readConfig(); db.open()");
	assert.match(await flip(h, "stopOld"), /refused: .*switch/); await flip(h);
	const code = join(h.own, "releases/before"); mkdirSync(join(code, "plugins/shared"), { recursive: true }); mkdirSync(join(h.own, "run"), { recursive: true });
	writeFileSync(join(code, "plugins/shared/own-keys.ts"), ""); writeFileSync(join(code, "plugins/shared/phi-home.ts"), "");
	const q = spawn("sleep", ["60"]), gone = new Promise(r => q.once("exit", r)); writeFileSync(join(h.own, "run", `${q.pid}.json`), JSON.stringify({ pid: q.pid, root: code, name: "before-14", loadedAt: Date.now() }));
	assert.match(await flip(h, "stopOld"), /refused: .*before-14/); assert.equal(h.json(".pix/config.json").only, undefined);
	q.kill(); await gone; assert.match(await flip(h, "stopOld"), /writes only/);
});
test("killed inside stop-old or write-old: check names it, and running it again puts it right", async () => {
	const h = fresh(); await only(h);
	settings(h, "own", { ...h.json(".pix/config.json"), only: undefined });
	assert.match(JSON.parse((await h.script("check")).text).writes, /unclear/); await flip(h, "stopOld"); assert.equal(JSON.parse((await h.script("check")).text).writes, "~/.pix");
});

// tools 2027-01-02, STEP7-PHI-DB.md: pix stops opening phi.db, and the way back.
const phiSet = (h, k, v, at = Date.now()) => sql(join(h.old, "phi.db"), "INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), at);
const ROWS = { "alert-claim:old": 1, "kept:s": [1], "talk:s": { on: true }, "pr-owner:o/r#1": "s", "brook-last-message": 9 };
const ready = async h => { await only(h); for (const [k, v] of Object.entries(ROWS)) phiSet(h, k, v); };
const SHARED = `[db.kvGet('kept:s', null), db.kvGet('talk:s', null), db.kvGet('pr-owner:o/r#1'), db.kvGet('brook-last-message')]`, ALL = Object.values(ROWS).slice(1);
/** The version before this one: same files, but it does not know the mark. */
const before = async (h, code) => { sql(join(h.own, "pix.db"), "DELETE FROM kv WHERE key='apart'"); try { return await h.pix(code); } finally { sql(join(h.own, "pix.db"), "INSERT INTO kv VALUES('apart','true',1)"); } };
test("apart: phi.db is not opened, all rows are read, logs in time order; backups only the user can read", async () => {
	const h = fresh(); await ready(h); await h.pix("db.logAdd('health', { n: 2 }, 2000); db.logAdd('health', { n: 1 }, 1000)");
	const said = await h.script("apart"); assert.ok(said.ok, said.text); assert.match(said.text, /5 rows copied, 3 claims and waiting messages taken out/);
	const dir = /backup: (.*)/.exec(said.text)[1]; assert.deepEqual([dir, join(dir, "phi.db"), join(dir, "pix.db")].map(p => lstatSync(p).mode & 0o777), [0o700, 0o600, 0o600]);
	assert.equal(sql(join(dir, "phi.db"), "SELECT count(*) n FROM kv WHERE key LIKE 'alert-claim:%'")[0].n, 1, "the backup is from before");
	const rows = phiRows(h);
	assert.deepEqual(await h.pix(`${WORK} out([db.claimOnce('alert-claim:old'), ${SHARED}, db.logRead('health').map(r => r.data.n), db.kvGet('fast'), db.stateDiffers(), db.open().prepare('PRAGMA database_list').all().map(r => r.name)])`),
		[false, [...ALL.slice(0, 3), 1], [1, 2, 2], 2, [], ["main"]]);
	assert.equal(phiRows(h), rows); assert.match((await h.script("apart")).text, /nothing to do/); assert.equal(JSON.parse((await h.script("check")).text).opens, "~/.pix");
});
test("apart, then the version before: what was delivered or deleted since does not come back, and a claim still holds", async () => {
	const h = fresh(); await ready(h); assert.ok((await h.script("apart")).ok);
	await h.pix("db.kvDel('kept:s'); db.kvDel('talk:s'); db.kvSet('brook-last-message', 10); db.open().exec(\"DELETE FROM kv WHERE key='alert-claim:old'\"); db.claimOnce('alert-claim:new')");
	assert.deepEqual(await before(h, `out([${SHARED}, db.claimOnce('alert-claim:old'), db.claimOnce('alert-claim:new')])`), [[null, null, "s", 10], true, false]);
});
test("apart: a session that is open sees it at its next call, also one in the middle of a write; old and new write at once", async () => {
	const h = fresh(); await ready(h); const names = "db.open().prepare('PRAGMA database_list').all().map(r => r.name)";
	const code = `const { execFileSync, spawn } = await import("node:child_process"); const go = w => execFileSync(process.execPath, [${JSON.stringify(SCRIPT)}, w]);
		const a = ${names}, d = db.writable(); d.exec("BEGIN IMMEDIATE"); db.kvSet("fast", 5);
		const p = spawn(process.execPath, [${JSON.stringify(SCRIPT)}, "apart"]); const end = new Promise(r => p.once("exit", r)); await new Promise(r => setTimeout(r, 1500));
		const waits = p.exitCode === null; db.kvSet("desk", "mid"); d.exec("COMMIT"); const exit = await end;
		const b = ${names}; db.kvSet("strip", 6); const mid = [db.kvGet("fast"), db.kvGet("desk"), db.kvGet("strip")]; go("together"); const c = ${names};
		out([a, waits, exit, b, mid, c, db.kvGet("strip")]);`;
	assert.deepEqual(await h.pix(code), [["main", "own"], true, 0, ["main"], [5, "mid", 6], ["main", "own"], 6]);
	assert.ok((await h.script("apart")).ok);
	// The old version has both files open from before the switch and never asks for the mark.
	const both = `const { DatabaseSync } = await import("node:sqlite"); const d = new DatabaseSync(${JSON.stringify(join(h.old, "phi.db"))}); d.exec("PRAGMA busy_timeout=30000"); d.prepare("ATTACH ? AS own").run(${JSON.stringify(join(h.own, "pix.db"))});
		for (let i = 0; i < 200; i++) { d.exec("BEGIN IMMEDIATE"); d.prepare("INSERT INTO own.kv VALUES(?,?,?)").run("health-old" + process.pid + i, "1", 1); d.exec("COMMIT"); } out(1);`;
	await Promise.all([h.pix(both), h.pix(both), ...[1, 2].map(n => h.pix(`for (let i = 0; i < 200; i++) db.kvSet("health-new${n}" + i, 1); out(1)`))]);
	assert.equal(await h.pix(`out(db.open().prepare("SELECT count(*) n FROM kv WHERE key LIKE 'health-old%' OR key LIKE 'health-new%'").get().n)`), 800);
});
test("apart stopped between its two steps: both files have the rows, and the second run does the rest", async () => {
	const h = fresh(); await ready(h); assert.equal(await h.pix("out(db.setStateApart())"), 5);
	assert.deepEqual(await h.pix(`out(${SHARED})`), ALL); assert.match((await h.script("apart")).text, /3 old rows taken out/); assert.deepEqual(await h.pix(`out(${SHARED})`), ALL);
});
test("apart refuses before stop-old, and while the live phi still writes there; write-old gives ~/.phi everything again", async () => {
	const h = fresh(), was = oldPix(h); was.set("route", 1); await flip(h); assert.match((await h.script("apart")).text, /stop-old/);
	assert.match(await flip(h, "stopOld"), /writes only/); phiSet(h, "kept:s", [1]);
	const live = join(h.old, "live/plugins/remote"); mkdirSync(live, { recursive: true }); writeFileSync(join(live, "index.ts"), "markBrookMessage();"); assert.match((await h.script("apart")).text, /update it first/);
	assert.ok(!existsSync(join(h.own, "backups")), "nothing was changed"); writeFileSync(join(live, "index.ts"), ""); assert.ok((await h.script("apart")).ok);
	await h.pix("db.kvSet('route', 2); db.claimOnce('alert-claim:n')"); assert.match((await h.script("write-old")).text, /all of pix's data/);
	const kv = Object.fromEntries(was.kv().map(r => [r.key, r.value])); assert.deepEqual([kv.route, kv["kept:s"], kv["alert-claim:n"]], ["2", "[1]", "1"]); assert.equal(JSON.parse((await h.script("check")).text).opens, "both");
});

test("every kv key and log kind the code names has an owner", async () => {
	const root = new URL("../../", import.meta.url).pathname, unknown = [];
	const { stdout } = await run("git", ["ls-files", "plugins", "scripts"], { cwd: root });
	for (const f of stdout.split("\n").filter(p => /\.(ts|mjs)$/.test(p) && existsSync(join(root, p)))) for (const m of readFileSync(join(root, f), "utf8").matchAll(/\b(kv(?:Get|Set|Del|Update)|log(?:Add|Read))(?:<[^(]*>)?\((["`])([^"`$]+)/g)) {
		const known = m[1].startsWith("kv") ? ownsKey(m[3]) || m[3].startsWith("kept:") : ownsKind(m[3]);
		if (!known) unknown.push(`${f}: ${m[1]} ${m[3]}`);
	}
	assert.deepEqual(unknown, []);
});
