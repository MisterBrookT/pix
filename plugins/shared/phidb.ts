// $PHI_HOME/phi.db: the small state every process (sessions, hub, daemon) shares. phi has its own code for the same file, so
// the format is the contract (tests/shared/phidb.test.mjs runs both on one file):
//   kv(key TEXT PRIMARY KEY, value TEXT json, updated INTEGER ms)
//   log(id INTEGER PRIMARY KEY, at INTEGER ms, kind TEXT, data TEXT json), index log_kind_at ON log(kind, at)
//   user_version 0 means version 1. A higher number: read, but do not write. Changes only add (a table, a column, a key).
//   Open: busy_timeout first, then WAL, then synchronous=NORMAL. Change a map: BEGIN IMMEDIATE on the one connection from
//   writable(), with this file's kvSet. Claim a key: INSERT OR IGNORE.
//
// pix's own copy, $PIX_HOME/pix.db (2026-12-30, "pix knows nothing of phi"): same tables, attached to the same connection as `own`.
//   State (kv, usage): one transaction writes both, so they cannot drift apart. Reads take phi.db, until kv `moved` = true in pix.db says
//     that pix.db is the one to read; then phi.db is still written, so an older version can come back.
//   Logs: a row is written to pix.db only. copied('log') is the last id of phi.db that is in pix.db too; a read takes pix.db and phi.db's
//     rows after that id, so none is missing and none comes twice. A kind that an older version needs too (own-keys.ts inBoth) is written
//     to both, and copied('log') moves past the new row in the same transaction.
//   A version from before this writes phi.db alone. That is seen at once, because reads take phi.db, and syncState() brings it over
//     (a deleted key too) when the next process opens the file, at each health run, and once more before `moved` is set.
//   It can also run after `moved` is set (a rollback without `own-data.mjs unswitch`). Then phi.db has a newer row than pix.db. A read takes
//     the newer row, and syncState() drops both marks: phi.db has all that either version wrote, so nothing is lost. /health says so.
//   No ~/.phi: pix.db is the only file, with `moved` set from the start.
//   With the mark `apart` in pix.db (own-data.mjs apart, 2027-01-02) too: phi.db is not opened. A process that has it open lets go of it at its
//     next call; until then it writes pix.db alone all the same, because `only` is set.
//   Every write transaction locks phi.db first, then pix.db (BEGIN IMMEDIATE takes them in that order), so two never wait for each other.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inBoth, ownsKey, ownsKind, phiWritesToo } from "./own-keys.ts";
import { hasPhi, homeRefusal, ownHome, phiHome } from "./phi-home.ts";
import { replaceJson } from "./replace-file.ts";

/** The highest user_version this code may write: 0, which means version 1. */
const USER_VERSION = 0;
/** How long a writer waits for the lock. Writes are single small rows, so a long wait only happens under heavy load. */
const BUSY_MS = 30_000;
const DAY_MS = 86_400_000, LOG_KEEP_MS = 90 * DAY_MS;
/** Kinds kept shorter than LOG_KEEP_MS. */
const LOG_KEEP_KIND_MS: Record<string, number> = { "proc-usage": 7 * DAY_MS };

export const phiDbPath = (h = phiHome()) => join(h, "phi.db");
const dbs = new Map<string, DatabaseSync>();
const userVersion = (db: DatabaseSync) => Number(db.prepare("PRAGMA user_version").get()?.user_version);

/** WAL can report "locked" at once, without the busy wait, while another process makes the same new file. */
export function useWal(db: DatabaseSync) {
	for (let i = 0; ; i++) try { db.exec("PRAGMA journal_mode=WAL"); return; }
	catch (e) { if (i > 50) throw e; const t = Date.now() + 20; while (Date.now() < t) { /* brief wait */ } }
}

const TABLES = (own = "") => `CREATE TABLE IF NOT EXISTS ${own}kv(key TEXT PRIMARY KEY, value TEXT, updated INTEGER);
	CREATE TABLE IF NOT EXISTS ${own}log(id INTEGER PRIMARY KEY, at INTEGER, kind TEXT, data TEXT);
	CREATE INDEX IF NOT EXISTS ${own}log_kind_at ON log(kind, at);`;
const USAGE = (own = "") => `CREATE TABLE IF NOT EXISTS ${own}usage(name TEXT, day TEXT, count INTEGER, PRIMARY KEY(name, day));`;
const both = new WeakSet<DatabaseSync>(); // connections with pix.db attached

/** Is pix.db the only file, also with a ~/.phi there? Asked at each open(): own-data.mjs sets and clears it while sessions run. */
function apart(own: string, had?: DatabaseSync): boolean {
	const ask = (db: DatabaseSync, at: string) => db.prepare(`SELECT value FROM ${at}.kv WHERE key='apart'`).get()?.value === "true";
	if (had) return ask(had, both.has(had) ? "own" : "main");
	if (!existsSync(own)) return false;
	const db = new DatabaseSync(own);
	try { db.exec(`PRAGMA busy_timeout=${BUSY_MS}`); return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='kv'").get() && ask(db, "main"); } finally { db.close(); }
}
/** Closed once the code that runs now, which may still use it, is done. */
function letGo(id: string, db: DatabaseSync): void { dbs.delete(id); setImmediate(() => { try { db.close(); } catch { /* closed already */ } }); }

/** The one connection per process, for reads (writes: writable()). h = the Phi home. Another one than this process's (tests) is only that file. */
export function open(h = phiHome()): DatabaseSync {
	return h === phiHome() ? openMine() : dbs.get(phiDbPath(h)) ?? keepOpen(phiDbPath(h), phiDbPath(h), false);
}
function openMine(): DatabaseSync {
	const own = join(ownHome(), "pix.db"), two = `${phiDbPath()} ${own}`, now = dbs.get(own) ?? dbs.get(two);
	if (now?.isTransaction) return now;
	const alone = !hasPhi() || apart(own, now), id = alone ? own : two, had = dbs.get(id);
	if (had) return had;
	if (now) letGo(alone ? two : own, now);
	return keepOpen(id, alone ? own : phiDbPath(), alone, alone ? undefined : own);
}
function keepOpen(id: string, p: string, alone: boolean, own?: string): DatabaseSync {
	// Both: a PHI_HOME asked for by name may not be there yet. ~/.phi itself is never made here (hasPhi).
	for (const dir of [join(p, ".."), ...(own ? [join(own, "..")] : [])]) mkdirSync(dir, { recursive: true });
	const db = connect(p, alone, own);
	dbs.set(id, db);
	return db;
}
/** `own`: pix.db, to attach to phi.db at `p`. */
function connect(p: string, alone: boolean, own?: string): DatabaseSync {
	const db = new DatabaseSync(p);
	try {
		// busy_timeout first: several processes opening a new db at once must wait, not fail on the WAL switch.
		db.exec(`PRAGMA busy_timeout=${BUSY_MS}`);
		if (userVersion(db) <= USER_VERSION) {
			useWal(db);
			// NORMAL: with FULL every commit fsyncs while it holds the write lock, and waiters starve on a slow disk. A crash of
			// the app loses nothing; a power cut may lose the last commits, never the file.
			db.exec("PRAGMA synchronous=NORMAL");
			db.exec(TABLES());
			if (alone) { db.exec(USAGE()); db.prepare("INSERT OR IGNORE INTO kv(key,value,updated) VALUES('moved','true',?)").run(Date.now()); }
			else if (own) attach(db, own);
		}
	} catch (e) { db.close(); throw e; }
	return db;
}
function attach(db: DatabaseSync, own: string): void {
	const file = new DatabaseSync(own); // WAL is set on its own connection: the retry in useWal is for one file
	try { file.exec(`PRAGMA busy_timeout=${BUSY_MS}`); useWal(file); file.exec(`${TABLES()}${USAGE()}CREATE TABLE IF NOT EXISTS copied(path TEXT PRIMARY KEY, upto INTEGER);`); } finally { file.close(); }
	db.prepare("ATTACH ? AS own").run(own);
	db.exec("PRAGMA own.synchronous=NORMAL");
	db.function("owns_key", { deterministic: true }, k => Number(ownsKey(String(k))));
	db.function("owns_kind", { deterministic: true }, k => Number(ownsKind(String(k))));
	db.function("in_both", { deterministic: true }, k => Number(inBoth(String(k))));
	db.function("phi_too", { deterministic: true }, k => Number(phiWritesToo(String(k))));
	both.add(db);
	syncState(db);
}

/** Does pix read its own copy? Asked at each read: another process may set it. */
const moved = (db: DatabaseSync): boolean => both.has(db) && db.prepare("SELECT value FROM own.kv WHERE key='moved'").get()?.value === "true";
/** Does pix write pix.db alone (own-data.mjs stop-old, PLAN step 14)? Then phi.db keeps pix's old rows as they were: a key only pix writes is
 * read in pix.db alone, or a deleted one would come back. */
const only = (db: DatabaseSync): boolean => moved(db) && db.prepare("SELECT value FROM own.kv WHERE key='only'").get()?.value === "true";
/** All of `work` in one write transaction on both files, or in the one that is open already. */
function whole<T>(db: DatabaseSync, work: () => T): T {
	if (db.isTransaction) return work();
	db.exec("BEGIN IMMEDIATE");
	try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { if (db.isTransaction) db.exec("ROLLBACK"); throw e; }
}

const DIFFERENT = `SELECT key, value, updated FROM main.kv WHERE owns_key(key) EXCEPT SELECT key, value, updated FROM own.kv`;
const GONE = `SELECT key FROM own.kv WHERE owns_key(key) EXCEPT SELECT key FROM main.kv`;
const LOG_END = "coalesce((SELECT upto FROM own.copied WHERE path='log'), 0)";
const NEW_ROWS = `FROM main.log WHERE id>${LOG_END} AND owns_kind(kind)`;
const COPY_LOGS = `INSERT INTO own.log(at,kind,data) SELECT at, kind, data ${NEW_ROWS} ORDER BY id;`;
const SET_LOG_END = "INSERT INTO own.copied(path,upto) SELECT 'log', coalesce(max(id),0) FROM main.log WHERE true ON CONFLICT(path) DO UPDATE SET upto=max(upto, excluded.upto);";
const COUNTS = "name LIKE '/%'"; // slash commands are pix's; `phone:` rows are phi's
const hasUsage = (db: DatabaseSync) => !!db.prepare("SELECT 1 FROM main.sqlite_master WHERE name='usage'").get();
/** Rows that only a version from before pix.db can have made while `moved` is set: newer in phi.db, or gone there. This version writes both at once. */
const OLDER_WROTE = `SELECT m.key FROM main.kv m LEFT JOIN own.kv o ON o.key=m.key WHERE owns_key(m.key) AND NOT phi_too(m.key) AND (o.key IS NULL OR m.updated>o.updated OR (m.updated=o.updated AND m.value<>o.value))
	UNION ALL SELECT key FROM (${GONE}) WHERE NOT phi_too(key)`;
const BACK = '"back"';
/** Did an older version run after `own-data.mjs switch`, so that pix reads ~/.phi again? Until the next switch or unswitch. */
export function fellBack(): boolean { const d = open(); return both.has(d) && d.prepare("SELECT value FROM own.kv WHERE key='moved'").get()?.value === BACK; }
/** Read ~/.phi again, settings and state. The settings first: a crash in between leaves `moved` here, and the next start does it again. */
function fallBack(db: DatabaseSync): void {
	const file = join(ownHome(), "config.json");
	let settings: Record<string, unknown> | undefined;
	try { settings = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>; } catch { /* none, or broken: /health names it */ }
	if (settings?.moved) { const { moved: _was, ...rest } = settings; replaceJson(file, rest); }
	db.prepare("UPDATE own.kv SET value=?, updated=? WHERE key='moved'").run(BACK, Date.now());
}
/** Bring what is only in phi.db to pix.db: rows, changes and deletions. One transaction, so a crash leaves nothing half done, and of many
 * processes the first does the work. Once `moved` is set state is left alone, unless an older version wrote. */
export function syncState(db = open()): void {
	if (!both.has(db) || userVersion(db) > USER_VERSION) return;
	const any = (sql: string) => !!db.prepare(`SELECT 1 FROM (${sql}) LIMIT 1`).get();
	const state = () => !moved(db) && (any(DIFFERENT) || any(GONE)), logs = () => any(`SELECT 1 ${NEW_ROWS}`), counts = () => !moved(db) && hasUsage(db);
	const older = () => moved(db) && !only(db) && any(OLDER_WROTE);
	if (!older() && !state() && !logs() && !counts()) return; // most starts: no lock
	whole(db, () => {
		if (older()) fallBack(db);
		if (state()) db.exec(`DELETE FROM own.kv WHERE key IN (${GONE});
			INSERT INTO own.kv(key,value,updated) SELECT * FROM (${DIFFERENT}) WHERE true ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated;`);
		if (logs()) db.exec(COPY_LOGS);
		db.exec(SET_LOG_END);
		if (counts()) db.exec(`DELETE FROM own.usage WHERE ${COUNTS}; INSERT INTO own.usage SELECT name, day, count FROM main.usage WHERE ${COUNTS};`);
	});
}
/** What differs between the two places: keys, and slash command counts. Empty: equal. */
export function stateDiffers(db = open()): string[] {
	if (!both.has(db) || only(db)) return [];
	const now = moved(db), keys = db.prepare(`SELECT key FROM (${DIFFERENT}) UNION SELECT key FROM (${GONE}) ORDER BY key`).all().map(r => String(r.key)).filter(k => !now || !phiWritesToo(k));
	const pairs = (from: string) => `SELECT name, day, count FROM ${from}.usage WHERE ${COUNTS}`;
	const n = hasUsage(db) && db.prepare(`SELECT 1 FROM (${pairs("main")} EXCEPT ${pairs("own")}) UNION ALL SELECT 1 FROM (${pairs("own")} EXCEPT ${pairs("main")}) LIMIT 1`).get();
	return n ? [...keys, "usage"] : keys;
}
export const stateMoved = (): boolean => { const d = open(); return !both.has(d) || moved(d); };
/** PLAN step 12b, by scripts/own-data.mjs: from now on every process reads pix.db, or phi.db again. Both files are equal when it is set: `on`
 * throws with the keys that differ; off, phi.db gets what pix.db has, because that is what was read. `also` runs in the same transaction. */
export function setStateMoved(on: boolean, also: () => void): void {
	const db = writable();
	if (!both.has(db)) throw new Error("there is no ~/.phi: pix reads ~/.pix already");
	whole(db, () => {
		syncState(db);
		if (!moved(db)) {
			const keys = stateDiffers(db); if (keys.length) throw new Error(`these are not the same in both places: ${keys.join(", ")}`);
		} else if (!on) toOld(db);
		also();
		if (on) db.prepare(PUT("own")).run("moved", "true", Date.now()); else db.exec("DELETE FROM own.kv WHERE key='moved'");
	});
}
/** phi.db gets pix's state as pix.db has it. */
function toOld(db: DatabaseSync): void {
	db.exec(`DELETE FROM main.kv WHERE owns_key(key) AND NOT phi_too(key) AND key NOT IN (SELECT key FROM own.kv);
		INSERT INTO main.kv(key,value,updated) SELECT * FROM own.kv WHERE owns_key(key) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated WHERE NOT phi_too(main.kv.key) OR excluded.updated>main.kv.updated;
		${USAGE()} DELETE FROM main.usage WHERE ${COUNTS}; INSERT INTO main.usage SELECT name, day, count FROM own.usage WHERE ${COUNTS};`);
}
export const stateOnlyOwn = (): boolean => { const d = open(); return !both.has(d) || only(d); };
/** PLAN step 14, by scripts/own-data.mjs. On: pix writes pix.db alone from now on. Off: phi.db first gets all that was written since: state, the claims (or
 * an older version sends an alert again), and the log rows it decides by. `also` runs in the same transaction. */
export function setStateOnly(on: boolean, also: () => void): void {
	const db = writable();
	if (!both.has(db)) throw new Error("there is no ~/.phi: pix writes only ~/.pix already");
	whole(db, () => {
		if (!moved(db)) throw new Error("pix still reads ~/.phi: `own-data.mjs switch` comes first");
		syncState(db);
		if (!moved(db)) throw new Error("an older pix wrote to ~/.phi after the switch: look at /health, then `own-data.mjs switch` again");
		if (on) { const keys = stateDiffers(db); if (keys.length) throw new Error(`these are not the same in both places: ${keys.join(", ")}`); }
		else if (only(db)) {
			toOld(db);
			db.exec(`INSERT OR IGNORE INTO main.kv(key,value,updated) SELECT key, value, updated FROM own.kv WHERE key LIKE 'alert-claim:%';
				INSERT INTO main.log(at,kind,data) SELECT at, kind, data FROM own.log WHERE in_both(kind) AND id>coalesce((SELECT upto FROM own.copied WHERE path='only'),0) ORDER BY id;`);
			db.exec(SET_LOG_END);
		}
		also();
		if (on) {
			db.prepare(PUT("own")).run("only", "true", Date.now());
			db.exec("INSERT INTO own.copied(path,upto) SELECT 'only', coalesce(max(id),0) FROM own.log WHERE true ON CONFLICT(path) DO UPDATE SET upto=excluded.upto");
		} else db.exec("DELETE FROM own.kv WHERE key='only'");
	});
}
const SHARED = "(key LIKE 'alert-claim:%' OR phi_too(key))", WAITING = "(key LIKE 'alert-claim:%' OR key LIKE 'kept:%' OR key LIKE 'talk:%')";
export const stateApart = (): boolean => { const d = open(); return hasPhi() && !both.has(d); };
/** STEP7-PHI-DB.md, by scripts/own-data.mjs: phi.db is not opened from now on. First pix.db gets what is only there and the mark, in one transaction that
 * phi.db has no part in. Then the claims and the waiting messages go from phi.db: an older version looks in both files, so one that is deleted
 * later would come back from there. Stopped in between, both files have them; `clearOld` does the rest. -> rows copied */
export function setStateApart(): number {
	const db = writable();
	if (!both.has(db) || !only(db)) throw new Error("pix still writes its rows in ~/.phi: `own-data.mjs stop-old` comes first");
	return whole(db, () => {
		syncState(db);
		const n = Number(db.prepare(`INSERT INTO own.kv(key,value,updated) SELECT key, value, updated FROM main.kv WHERE ${SHARED}
			ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated WHERE excluded.updated>own.kv.updated AND excluded.key NOT LIKE 'alert-claim:%'`).run().changes);
		const left = db.prepare(`SELECT m.key FROM main.kv m LEFT JOIN own.kv o ON o.key=m.key WHERE ${SHARED.replaceAll("key", "m.key")} AND (o.key IS NULL OR (o.updated<m.updated AND m.key NOT LIKE 'alert-claim:%'))`).all();
		if (left.length) throw new Error(`not copied: ${left.map(r => String(r.key)).join(", ")}`);
		db.prepare(PUT("own")).run("apart", "true", Date.now());
		return n;
	});
}
/** Only with the mark set: pix.db has all of these. */
export function clearOld(): number {
	if (!stateApart()) throw new Error("pix still opens ~/.phi/phi.db");
	const db = new DatabaseSync(phiDbPath());
	try { db.exec(`PRAGMA busy_timeout=${BUSY_MS}`); return Number(db.prepare(`DELETE FROM kv WHERE ${WAITING}`).run().changes); } finally { db.close(); }
}
/** phi.db is opened again. Nothing is copied: pix.db stays the one that counts. */
export function setStateTogether(): void { writable().exec("DELETE FROM kv WHERE key='apart'"); }
export function closePhiDb() { for (const d of dbs.values()) try { d.close(); } catch { /* already closed */ } dbs.clear(); }

/** The connection, unless a newer program raised the file's version. Asked at each write: that can happen while it is open. */
function current(h?: string): DatabaseSync {
	const db = open(h), v = userVersion(db);
	if (v > USER_VERSION) throw new Error(`phi.db (${phiDbPath(h)}) has format version ${v}; this pix knows version 1 and is not writing to it. Update pix.`);
	return db;
}
/** The connection for a write of your own (a transaction, INSERT OR IGNORE). Throws for a newer file, or the real home in a check run. */
export function writable(h = phiHome()): DatabaseSync {
	const reason = homeRefusal(undefined, h);
	if (reason) throw new Error(reason);
	return current(h);
}

const PUT = (at: string) => `INSERT INTO ${at}.kv(key,value,updated) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated`;
export function kvGet<T = unknown>(key: string, fallback?: T, h = phiHome()): T {
	try {
		const d = open(h), from = ownsKey(key) && only(d) && !phiWritesToo(key) ? "(SELECT *, 1 AS mine FROM own.kv)" : ownsKey(key) && moved(d) ? "(SELECT *, 1 AS mine FROM own.kv UNION ALL SELECT *, 0 FROM main.kv)" : "(SELECT *, 0 AS mine FROM main.kv)";
		const r = d.prepare(`SELECT value FROM ${from} WHERE key=? ORDER BY updated DESC, mine DESC LIMIT 1`).get(key);
		return r ? JSON.parse(r.value as string) : fallback as T;
	} catch { return fallback as T; }
}
/** Our key goes to both files, the new one last. */
export function kvSet(key: string, value: unknown, h = phiHome()): void {
	const d = writable(h), row = [key, JSON.stringify(value), Date.now()] as const;
	if (!ownsKey(key) || !both.has(d)) { d.prepare(PUT("main")).run(...row); return; }
	whole(d, () => { if (!only(d)) d.prepare(PUT("main")).run(...row); d.prepare(PUT("own")).run(...row); });
}
export function kvDel(key: string, h = phiHome()): void {
	const d = writable(h), del = (at: string) => d.prepare(`DELETE FROM ${at}.kv WHERE key=?`).run(key);
	if (!ownsKey(key) || !both.has(d)) { del("main"); return; }
	whole(d, () => { if (!only(d) || phiWritesToo(key)) del("main"); del("own"); }); // phi's own row of a shared key goes too
}

/** dev-loop 12-21 ("one send"): several processes run the same health check; the first to claim the key sends, the rest see it taken.
 * It must be new in both files, so a version that knows only one of them is kept out too. */
export function claimOnce(key: string, now = Date.now()): boolean {
	const d = writable(), put = (at: string) => d.prepare(`INSERT OR IGNORE INTO ${at}.kv(key,value,updated) VALUES(?,?,?)`).run(key, "1", now).changes === 1;
	if (!both.has(d)) return put("main");
	const free = () => !d.prepare("SELECT 1 FROM main.kv WHERE key=?").get(key);
	return whole(d, () => { const old = only(d) ? free() : put("main"), own = put("own"); return old && own; });
}

/** The file that takes a new row of this kind. */
const logAt = (d: DatabaseSync, kind: string) => both.has(d) && ownsKind(kind) ? "own" : "main";
export function logAdd(kind: string, data: unknown, at = Date.now(), h?: string): void {
	const d = current(h), row = [at, kind, JSON.stringify(data)] as const, put = (place: string) => d.prepare(`INSERT INTO ${place}.log(at,kind,data) VALUES(?,?,?)`).run(...row);
	if (!both.has(d) || !inBoth(kind)) { put(logAt(d, kind)); return; }
	whole(d, () => { if (only(d)) { put("own"); return; } put("main"); d.exec(COPY_LOGS); d.exec(SET_LOG_END); });
}
export function logRead<T = unknown>(kind: string, since = 0, h?: string): { at: number; data: T }[] {
	const rows = (from: string, more = "") => `SELECT at, data, id, '${from}' AS place FROM ${from}.log WHERE kind=$kind AND at>=$since${more}`;
	try {
		const d = open(h), joined = logAt(d, kind) === "own";
		const sql = joined ? `${rows("own")} UNION ALL ${rows("main", ` AND id>${LOG_END}`)} ORDER BY at, place DESC, id` : `${rows("main")} ORDER BY at, id`;
		return d.prepare(sql).all({ $kind: kind, $since: since }).map(r => ({ at: r.at as number, data: JSON.parse(r.data as string) }));
	} catch { return []; }
}
const places = (d: DatabaseSync) => both.has(d) ? ["main", "own"] : ["main"];
/** Keep the last `n` rows of a kind. */
export function logKeep(kind: string, n: number): void {
	const d = writable();
	for (const at of inBoth(kind) && !only(d) ? places(d) : [logAt(d, kind)]) d.prepare(`DELETE FROM ${at}.log WHERE kind=? AND id NOT IN (SELECT id FROM ${at}.log WHERE kind=? ORDER BY at DESC, id DESC LIMIT ?)`).run(kind, kind, n);
}
/** SQLite gives the id of a deleted last row again, so `copied` never stays above phi.db's last id. */
const lowerEnd = (d: DatabaseSync) => { if (both.has(d)) d.exec("UPDATE own.copied SET upto=min(upto, (SELECT coalesce(max(id),0) FROM main.log)) WHERE path='log'"); };
/** Drop old rows: 90 days, or the kind's own time. */
export function prune(now = Date.now(), h?: string): void {
	const d = current(h);
	for (const at of only(d) ? ["own"] : places(d)) { // phi drops its own old rows
		d.prepare(`DELETE FROM ${at}.log WHERE at<?`).run(now - LOG_KEEP_MS);
		for (const [k, ms] of Object.entries(LOG_KEEP_KIND_MS)) d.prepare(`DELETE FROM ${at}.log WHERE kind=? AND at<?`).run(k, now - ms);
	}
	lowerEnd(d);
}
/** Drop every row of a kind (tests and resets). */
export function logClear(kind: string, h?: string): void { const d = current(h); for (const at of places(d)) d.prepare(`DELETE FROM ${at}.log WHERE kind=?`).run(kind); lowerEnd(d); }

/** One more use of a slash command on `day`. */
export function usageAdd(name: string, day: string, h?: string): void {
	const d = writable(h);
	d.exec(USAGE());
	whole(d, () => { for (const at of !name.startsWith("/") ? ["main"] : only(d) ? ["own"] : places(d)) d.prepare(`INSERT INTO ${at}.usage(name,day,count) VALUES(?,?,1) ON CONFLICT(name,day) DO UPDATE SET count=count+1`).run(name, day); });
}
export function usageSince(day: string, h?: string): { name: string; count: number }[] {
	const d = open(h), old = hasUsage(d);
	const from = moved(d) ? `(SELECT * FROM own.usage${old ? ` UNION ALL SELECT * FROM main.usage WHERE NOT ${COUNTS}` : ""})` : "main.usage";
	if (!old && !moved(d)) return []; // nothing counted yet
	return d.prepare(`SELECT name, SUM(count) AS count FROM ${from} WHERE day>=? GROUP BY name ORDER BY count DESC, name`).all(day).map(r => ({ name: String(r.name), count: Number(r.count) }));
}
