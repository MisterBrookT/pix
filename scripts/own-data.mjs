#!/usr/bin/env node
// Moves pix's data from ~/.phi to ~/.pix, one part at a time, run by hand (2026-12-30, "pix knows nothing of phi"). kv rows, logs and
// settings copy themselves (shared/phidb.ts, shared/config.ts); this is for the rest.
//   node scripts/own-data.mjs check             what is where, and what differs; ends with 1 when something does
//   node scripts/own-data.mjs history           copy history.db
//   node scripts/own-data.mjs move <folder>     proactive, boards, avatars, runs or artifacts/images
//   node scripts/own-data.mjs back <folder>     the way back
//   node scripts/own-data.mjs switch            pix reads its settings and state in ~/.pix from now on; both places are still written
//   node scripts/own-data.mjs unswitch          reads ~/.phi again. Do this BEFORE a release from before release C runs again
//   node scripts/own-data.mjs stop-old          pix writes nothing of its own in ~/.phi from now on (PLAN step 14)
//   node scripts/own-data.mjs write-old         ~/.phi gets all that was written since, and is written again. scripts/update.mjs does it by itself before a version that needs it goes live
//   node scripts/own-data.mjs apart             pix does not open ~/.phi/phi.db any more; backs both files up first. Again after a stop: it does the rest
//   node scripts/own-data.mjs together          opens it again. Going back to an older version does not need this
// A folder is not copied: about 20 processes have foryou.db open, and a copy would give two lists. Folder and link change places in one
// step (renamex_np RENAME_SWAP), so at no moment is a path missing where a writer would make a second database. Open files stay open.
// Stop the 4u daemon before `move proactive`, and start it after: it refuses while one runs.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { configDiffers, readConfig, setSettingsMoved, setSettingsOnly, syncConfig } from "../plugins/shared/config.ts";
import { hasPhi, onlyOwn, ownHome, phiHome, pixHome, settingsHome } from "../plugins/shared/phi-home.ts";
import { clearOld, closePhiDb, fellBack, phiDbPath, setStateApart, setStateMoved, setStateOnly, setStateTogether, stateApart, stateDiffers, stateMoved, stateOnlyOwn, syncState } from "../plugins/shared/phidb.ts";
import { runFiles } from "../plugins/shared/run-files.ts";

export const FOLDERS = ["proactive", "boards", "avatars", "runs", "artifacts/images", "slots"];
/** Does the pix in this folder know the mark `only`? */
export const knowsOnly = root => { try { return readFileSync(join(root, "plugins/shared/phi-home.ts"), "utf8").includes("onlyOwn"); } catch { return false; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const isFolder = path => !!stat(path)?.isDirectory(), isLink = path => !!stat(path)?.isSymbolicLink();

/** The folder and the link at `own` and `old` change places in one step. Node has no call for it; perl is on every Mac. `then`: right
 * after it, a link to there is put at `own`. In the same process, because until then that path leads nowhere, and a process that opened
 * the database by it gets an I/O error (seen 6 times in 40 tries with two processes, 2026-12-30). */
function swap(own, old, then) {
	const call = { darwin: [488, -2], "linux x64": [316, -100], "linux arm64": [276, -100] }, [number, here] = call[process.platform] ?? call[`${process.platform} ${process.arch}`] ?? [];
	if (!number) throw new Error(`cannot swap two paths on ${process.platform} ${process.arch}`);
	const next = `${own}.${process.pid}.link`, code = `my ($a, $b, $next) = @ARGV; syscall(${number}, ${here}, $a, ${here}, $b, 2) == 0 or die "swap: $!\\n"; !$next or rename($next, $a) or die "link: $!\\n"`;
	if (then) symlinkSync(then, next);
	try { execFileSync("/usr/bin/perl", ["-e", code, own, old, ...(then ? [next] : [])], { stdio: ["ignore", "ignore", "pipe"] }); } finally { rmSync(next, { force: true }); }
}
/** Put a link at `path`, over a link that is there, in one step. */
function link(to, path) {
	const tmp = `${path}.${process.pid}.link`;
	symlinkSync(to, tmp); renameSync(tmp, path);
}
const places = name => {
	if (!FOLDERS.includes(name)) throw new Error(`which folder? ${FOLDERS.join(", ")}`);
	if (!hasPhi()) throw new Error("there is no ~/.phi: everything is in ~/.pix already");
	return { old: join(phiHome(), name), own: join(ownHome(), name) };
};

export function move(name) {
	const { old, own } = places(name);
	if (isLink(old) && isFolder(own) && readlinkSync(old) === own) return `${name}: moved before, nothing to do`;
	if (isLink(old)) throw new Error(`${old} is a link to ${readlinkSync(old)}: not moved`);
	mkdirSync(old, { recursive: true }); mkdirSync(dirname(own), { recursive: true });
	if (statSync(old).dev !== statSync(dirname(own)).dev) throw new Error(`${old} and ${own} are on different disks: not moved`);
	let aside = "";
	if (stat(own) && !isLink(own)) {
		const files = isFolder(own) ? readdirSync(own, { recursive: true }).map(String) : ["(a file)"], data = files.filter(f => !f.endsWith(".log"));
		if (data.length) throw new Error(`${own} holds data already (${data.slice(0, 3).join(", ")}): not moved`);
		aside = `${own}.before-${stamp()}`; renameSync(own, aside);
	}
	const inode = statSync(old).ino;
	link(own, own); // it points to itself until the swap puts it at the old path
	swap(own, old);
	if (statSync(own).ino !== inode || statSync(old).ino !== inode) throw new Error(`${name}: the two paths do not lead to the same folder; look before anything else runs`);
	return `${name}: moved to ${own}, with a link at ${old}${aside ? `; what was there is in ${aside}` : ""}`;
}
export function back(name) {
	const { old, own } = places(name);
	if (isFolder(old)) {
		if (isLink(own) && readlinkSync(own) !== old) link(old, own); // a stop right after the swap
		return `${name}: is in ${old}, nothing to do`;
	}
	if (!isLink(old) || !isFolder(own) || readlinkSync(old) !== own) throw new Error(`${name}: ${old} is not the link that move made: not changed`);
	swap(own, old, old);
	return `${name}: back in ${old}, with a link at ${own}`;
}

const TABLES = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'fts%' AND name NOT LIKE 'sqlite%' ORDER BY name";
/** Rows per table. */
export function counts(path) {
	const d = new DatabaseSync(path, { readOnly: true });
	try { d.exec("PRAGMA busy_timeout=5000"); return Object.fromEntries(d.prepare(TABLES).all().map(({ name }) => [name, d.prepare(`SELECT count(*) AS n FROM "${name}"`).get().n])); } finally { d.close(); }
}
function sound(path) {
	const d = new DatabaseSync(path, { readOnly: true });
	try { const [r] = d.prepare("PRAGMA quick_check(1)").all(); if (r.quick_check !== "ok") throw new Error(`${path}: ${r.quick_check}`); } finally { d.close(); }
}
/** A whole, checked copy of a database that others may write to; `to` appears only when it is good. */
async function copyDb(from, to) {
	mkdirSync(dirname(to), { recursive: true });
	const tmp = `${to}.${process.pid}.tmp`, d = new DatabaseSync(from, { readOnly: true });
	try {
		d.exec("PRAGMA busy_timeout=5000");
		await backup(d, tmp, { rate: 1e9 }); // all pages in one step: no writer can make it start again
		sound(tmp);
		linkSync(tmp, to); // fails when another run was first
	} finally { d.close(); for (const end of ["", "-wal", "-shm", "-journal"]) rmSync(tmp + end, { force: true }); }
}
export async function copyHistory() {
	const old = join(phiHome(), "history.db"), own = join(ownHome(), "history.db");
	if (existsSync(own)) return "history.db: copied before, nothing to do";
	if (!hasPhi() || !existsSync(old)) return "history.db: none to copy; it fills from the session files";
	const before = counts(old);
	await copyDb(old, own);
	const after = counts(own), less = Object.keys(before).filter(t => !(after[t] >= before[t]) && t !== "time_pending");
	if (less.length) throw new Error(`history.db: fewer rows in the copy: ${less.map(t => `${t} ${before[t]} -> ${after[t]}`).join(", ")}`);
	return `history.db: copied, ${Object.entries(after).map(([t, n]) => `${t} ${n}`).join(", ")}`;
}

/** What differs between the two places, and where the folders are. */
export function check() {
	readConfig(); syncConfig(); syncState();
	const writes = onlyOwn() && stateOnlyOwn() ? "~/.pix" : onlyOwn() === stateOnlyOwn() ? "both" : "unclear: run stop-old or write-old again";
	const at = name => { const { old, own } = places(name); return isFolder(old) ? "~/.phi" : isLink(old) && isFolder(own) ? "~/.pix" : existsSync(old) || existsSync(own) ? "unclear" : "nowhere"; };
	return { writes, opens: stateApart() || !hasPhi() ? "~/.pix" : "both", settings: configDiffers(), state: stateDiffers(), folders: Object.fromEntries(FOLDERS.map(n => [n, at(n)])), history: existsSync(join(ownHome(), "history.db")) ? "~/.pix" : "~/.phi" };
}

/** Every file this user's processes have open: {pid, inode, path}. */
function openFiles() {
	const r = spawnSync("lsof", ["-nP", "-u", String(process.getuid()), "-F", "pin"], { encoding: "utf8", maxBuffer: 1 << 28 }); // it ends with 1 when it could not see some file
	if (r.error || !r.stdout) throw new Error("lsof does not work, so nobody can say who has a database open: nothing was changed");
	const out = []; let pid = 0, inode = 0;
	for (const l of r.stdout.split("\n")) {
		if (l[0] === "p") pid = Number(l.slice(1)); else if (l[0] === "f") inode = 0; else if (l[0] === "i") inode = Number(l.slice(1));
		else if (l[0] === "n" && l.endsWith(".db")) out.push({ pid, inode, path: l.slice(1) });
	}
	return out;
}
/** Who has a foryou.db open under these folders. */
const holders = folders => openFiles().filter(h => folders.some(f => h.path === join(f, "foryou.db")));
/** The 4u daemons that use this data: any one when this is the user's real ~/.phi, else (a copy) one that has the file open. */
function daemons(open) {
	const real = resolve(phiHome()) === join(userInfo().homedir, ".phi"), has = new Set(open.map(h => h.pid));
	return execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").map(l => l.trim()).filter(l => /node\S* .*foryou\/daemon\.ts/.test(l)).map(l => Number.parseInt(l, 10)).filter(pid => real || has.has(pid));
}
const real = path => { try { return realpathSync(path); } catch { return path; } };
/** Everything around the swap of 4u's folder. The write lock is held from before the swap to after the count, so nobody is in the middle
 * of a write and the counts must be equal. */
async function moveChecked(name, act) {
	const { old, own } = places(name), db = join(old, "foryou.db");
	if (name !== "proactive" || !existsSync(db)) return act(name);
	const folders = () => [...new Set([old, own, real(old), real(own), join(real(dirname(old)), name), join(real(dirname(own)), name)])];
	const running = daemons(holders(folders()));
	if (running.length) throw new Error(`the 4u daemon runs (pid ${running.join(", ")}): stop it first; nothing was moved`);
	const kept = join(ownHome(), "backups", `foryou-${stamp()}.db`);
	await copyDb(db, kept);
	const d = new DatabaseSync(db);
	try {
		d.exec("PRAGMA busy_timeout=2000");
		try { d.exec("BEGIN IMMEDIATE"); } catch (e) { throw new Error(`a process is writing to foryou.db (${e.message}): try again; nothing was moved`); }
		const before = JSON.stringify(counts(db)), said = act(name), after = JSON.stringify(counts(db));
		d.exec("ROLLBACK");
		sound(db);
		const inode = statSync(db).ino, open = holders(folders()), other = open.filter(h => h.inode !== inode);
		const wrong = [...(before === after ? [] : [`the rows are not the same: ${before} -> ${after}`]), ...(other.length ? [`pid ${other.map(h => h.pid).join(", ")} has another foryou.db open`] : [])];
		if (wrong.length) throw new Error(`${said}\nBUT ${wrong.join("; ")}. The backup is ${kept}`);
		return `${said}\nbackup: ${kept}\nrows, same before and after: ${after}\nquick_check: ok\n${new Set(open.map(h => h.pid)).size} processes have it open, all the same file (inode ${inode})`;
	} finally { d.close(); }
}
/** Who still runs a pix from before release C, which knows only phi.db: by the sessions' own records, and by who has phi.db open without pix.db. */
function olderPix() {
	const known = root => existsSync(join(root, "plugins/shared/own-keys.ts"));
	const sessions = runFiles(join(pixHome(), "run")).filter(f => !f.record?.root || !known(f.record.root)).map(f => `${f.record?.name ?? "a session"} (pid ${f.pid})`);
	const open = openFiles(), at = (home, name) => new Set([join(home, name), join(real(home), name)]), has = paths => new Set(open.filter(h => paths.has(h.path)).map(h => h.pid));
	const own = has(at(ownHome(), "pix.db"));
	const live = join(pixHome(), "live"), since = known(live) ? lstatSync(live).mtimeMs : Infinity;
	return [...sessions, ...[...has(at(phiHome(), "phi.db"))].filter(pid => pid !== process.pid && !own.has(pid) && !phiOnly(pid, since)).map(pid => `pid ${pid} (has phi.db open and not pix.db)`)];
}
/** phi's own processes have only phi.db open. Its helper programs in bin/ hold no pix code. Its server does (plugins/<name>/api.ts) and keeps the
 * copy it loaded first until it restarts, so it counts as new only when it started after ~/.pix/live last changed. */
function startOf(pid) {
	const line = spawnSync("/bin/ps", ["-o", "lstart=,command=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }).stdout?.trim() ?? "";
	return { started: Date.parse(`${line.slice(0, 24)} UTC`), command: line.slice(24).trim() };
}
function phiOnly(pid, since) {
	const { started, command } = startOf(pid), homes = [phiHome(), real(phiHome())];
	if (homes.some(h => command.startsWith(`${h}/bin/`))) return true;
	return homes.some(h => command.includes(` ${h}/releases/`) || command.includes(` ${h}/live/`)) && started > since;
}
/** phi changes the account list through pix only when these are listed; else it writes ~/.phi/config.json, which pix would no longer read. */
const accountsListed = () => { const l = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).pixInterface?.api?.account ?? []; return ["accountList", "updateAccountList"].every(n => l.includes(n)); };
const settingsAreMoved = () => settingsHome() === ownHome();
export function readNew({ listed = accountsListed() } = {}) {
	if (!hasPhi()) return "there is no ~/.phi: pix reads ~/.pix already, nothing to do";
	if (stateMoved() && settingsAreMoved()) return "pix reads ~/.pix already, nothing to do";
	if (!listed) throw new Error("package.json does not list accountList and updateAccountList: phi would change accounts in ~/.phi/config.json, which pix would not read. Nothing was changed");
	const older = olderPix();
	if (older.length) throw new Error(`these run a pix that writes only to ~/.phi: ${older.join(", ")}. Restart them first; nothing was changed`);
	readConfig(); syncConfig();
	setStateMoved(true, () => setSettingsMoved(true));
	return "pix reads ~/.pix from now on, settings and state; ~/.phi is still written";
}
export function readOld() {
	if (!hasPhi()) throw new Error("there is no ~/.phi to go back to");
	if (!stateMoved() && !settingsAreMoved() && !fellBack()) return "pix reads ~/.phi already, nothing to do";
	if (stateOnlyOwn() || onlyOwn()) writeOld();
	readConfig(); syncConfig();
	setStateMoved(false, () => setSettingsMoved(false));
	return "pix reads ~/.phi again, settings and state";
}
/** Who runs a pix that does not know the mark `only`: it would find rows gone in phi.db and read that file again. A session by its own record (it
 * reloads in place); any other process that has pix.db open (4u's daemon, phi's server) keeps what it loaded, so it must have started after the last switch. */
function beforeOnly() {
	const live = join(pixHome(), "live"), files = runFiles(join(pixHome(), "run")), pids = new Set(files.map(f => f.pid));
	const since = knowsOnly(live) ? lstatSync(live).mtimeMs : Infinity, paths = new Set([join(ownHome(), "pix.db"), join(real(ownHome()), "pix.db")]);
	const others = [...new Set(openFiles().filter(h => paths.has(h.path)).map(h => h.pid))].filter(pid => pid !== process.pid && !pids.has(pid) && !(startOf(pid).started > since));
	return [...files.filter(f => !f.record?.root || !knowsOnly(f.record.root)).map(f => `${f.record?.name ?? "a session"} (pid ${f.pid})`), ...others.map(pid => `pid ${pid} (${startOf(pid).command.slice(0, 80)})`)];
}
export function stopOld() {
	if (!hasPhi()) return "there is no ~/.phi: pix writes only ~/.pix already, nothing to do";
	if (stateOnlyOwn() && onlyOwn()) return "pix writes only ~/.pix already, nothing to do";
	const older = [...olderPix(), ...beforeOnly()];
	// ps gives whole seconds: one that started in the second of the release counts as older, which is the safe side (2027-01-01: 4u's daemon).
	if (older.length) throw new Error(`these run a pix that does not know this step: ${older.join(", ")}. Restart them first (one that started in the same second as the release too); nothing was changed`);
	readConfig(); syncConfig();
	setStateOnly(true, () => setSettingsOnly(true));
	return "pix writes only ~/.pix from now on; what it had in ~/.phi stays there as it is";
}
export function writeOld() {
	if (!hasPhi()) throw new Error("there is no ~/.phi to write to");
	if (!stateOnlyOwn() && !onlyOwn()) return "~/.phi is written already, nothing to do";
	if (stateApart()) setStateTogether();
	setStateOnly(false, () => setSettingsOnly(false));
	syncConfig();
	const keys = configDiffers();
	return `~/.phi has all of pix's data again and is written${keys.length ? `. BUT ${keys.join(", ")} was changed by hand in ~/.phi/config.json and is not the same` : ""}`;
}
/** A phi from before 2027-01-03 writes in phi.db when brook last wrote; pix would no longer see it. */
const phiMarks = () => { try { return readFileSync(join(phiHome(), "live/plugins/remote/index.ts"), "utf8").includes("markBrookMessage"); } catch { return false; } };
export async function goApart() {
	if (!hasPhi()) return "there is no ~/.phi: pix opens only ~/.pix already, nothing to do";
	if (stateApart()) { const n = clearOld(); return n ? `pix opens only ~/.pix already; ${n} old rows taken out of phi.db` : "pix opens only ~/.pix already, nothing to do"; }
	if (!stateOnlyOwn() || !onlyOwn()) throw new Error("pix still writes in ~/.phi: `own-data.mjs stop-old` comes first; nothing was changed");
	if (phiMarks()) throw new Error("the phi that is live still writes in phi.db when brook last wrote: update it first; nothing was changed");
	const dir = join(ownHome(), "backups", `apart-${stamp()}`); mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
	try { for (const from of [phiDbPath(), join(ownHome(), "pix.db")]) { const to = join(dir, from.endsWith("phi.db") ? "phi.db" : "pix.db"); await copyDb(from, to); chmodSync(to, 0o600); } }
	catch (e) { rmSync(dir, { recursive: true, force: true }); throw new Error(`no backup, so nothing was changed: ${e.message}`); }
	const copied = setStateApart(), gone = clearOld();
	return `pix opens only ~/.pix from now on: ${copied} rows copied, ${gone} claims and waiting messages taken out of phi.db\nbackup: ${dir}`;
}
export function goTogether() {
	if (!stateApart()) return "pix opens ~/.phi/phi.db already, nothing to do";
	setStateTogether(); closePhiDb();
	return "pix opens ~/.phi/phi.db again; its own rows stay in ~/.pix";
}
const COMMANDS = {
	apart: goApart,
	together: goTogether,
	"stop-old": stopOld,
	"write-old": writeOld,
	switch: () => readNew(),
	unswitch: readOld,
	check: () => { const r = check(); if (r.settings.length || r.state.length) process.exitCode = 1; return JSON.stringify(r, null, 2); },
	history: copyHistory,
	move: name => moveChecked(name, move),
	back: name => moveChecked(name, back),
};
if (import.meta.main) {
	const [what, name] = process.argv.slice(2), run = Object.hasOwn(COMMANDS, what ?? "") ? COMMANDS[what] : undefined;
	try { if (!run) throw new Error(`own-data.mjs ${Object.keys(COMMANDS).join(" | ")}`); console.log(await run(name)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
