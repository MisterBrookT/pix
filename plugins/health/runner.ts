// Checks record failures and route owned alerts to their sessions, never to 4u.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fellBack, kvGet, kvSet, logAdd, syncState } from "../shared/phidb.ts";
import { configDefaults, configEdited, configProblem, readConfig, syncConfig } from "../shared/config.ts";
import { checkDisk, checkMemory, readFreeBytes, readMemory, readSwapBytes, readWakeMs, type MemoryState } from "./resources.ts";
import { diskHints, indexRun, viewsRun } from "./child.ts";
import { handOutIssues } from "./issue-tasks.ts";
import { checkLostMessages } from "./lost-messages.ts";
import { checkOldVersions } from "./old-versions.ts";
import { checkDaemon, checkMsgsync } from "./services.ts";
import { leftJobs } from "../job/left.ts";
import { checkSessionMemory } from "./session-memory.ts";
import { devRepos } from "./dev-store.ts";
import { githubLate, githubNight, readGithubNights } from "./github-nightly.ts";
import { nightSources, trackNightly, type Nightly, type NightSource } from "./nightly-issues.ts";
import { checkOwner, listsRepo, readOwners, repoOwner, type Owners } from "./owners.ts";
import { limitsOf } from "./settings.ts";
import { checkUnreadWakes } from "./unread-wakes.ts";
import { tell, type Tell } from "./tell.ts";

/** `run`: the source run the result is about (the nightly's `at`); its alert is sent once per run, never reminded. `repo`: the repo it is about. `down`: the session it is about, which cannot be told. */
export type Result = { id: string; fail?: string; skip?: boolean; run?: string; repo?: string; down?: string };
export type Check = { id: string; run: () => Omit<Result, "id"> | Promise<Omit<Result, "id">> };
// foryou.db is 4u's store; loaded lazily so health loads without the 4u plugin (and no static cross-plugin import).
const store = () => import("../foryou/db.ts");

type SourceRow = { name: string; last_ok: string | null; last_error: string | null; error_at: string | null };
/** A source (a chat, the Feishu chat list, Gmail…) that failed and has had no good read for over an hour. Nothing is read while the
 * Mac sleeps (2026-12-27: 18 sources "failed" after half an hour of naps), so within an hour of a wake it is not known yet. */
export function checkSources(rows: SourceRow[], now = Date.now(), hours = 1, wokeAt = 0): Omit<Result, "id"> {
	const bad = rows.filter(s => s.error_at && (!s.last_ok || s.last_ok < s.error_at) && now - Date.parse(s.last_ok ?? s.error_at) > hours * 3_600_000)
		.map(s => `${s.name}: no good read for ${Math.round((now - Date.parse(s.last_ok ?? s.error_at!)) / 3_600_000)} h (${String(s.last_error ?? "").slice(0, 120)})`);
	if (bad.length && now - wokeAt <= hours * 3_600_000) return { skip: true };
	return bad.length ? { fail: `4u cannot read ${bad.length} source${bad.length === 1 ? "" : "s"}: ${bad.slice(0, 4).join("; ")}${bad.length > 4 ? ` (+${bad.length - 4} more)` : ""}` } : {};
}

/** The 4u round's model call: the same error 3 rounds in a row (foryou.db meta model_error = {error, n}). The text has no running count: a changed text is a new alert. */
export function checkModel(streak: { error: string; n: number } | null | undefined) {
	const { rounds } = limitsOf("4u-model");
	return streak && streak.n >= rounds! ? { fail: `4u model step failed ${rounds} rounds in a row: ${streak.error.slice(0, 200)}` } : {};
}

/** One night's full run. No record yet = skip. */
export function checkNightly(n: Nightly | undefined): Omit<Result, "id"> {
	if (!n || n.ok === undefined) return { skip: true };
	if (n.ok) return {};
	// Every red file has an issue and an owner (nightly-issues.ts); the alert is for a red that names no file.
	const crashed = (n.packages ?? []).some(x => x.code !== 0 && !x.breaks && !x.failed?.length);
	if (!crashed && !n.problem && (n.failures?.length || n.packages?.some(x => x.breaks?.length || x.failed?.length))) return { skip: true };
	return { fail: `nightly: ${n.text || "red, see ~/.phi/logs/nightly.log"}`, ...(n.at ? { run: n.at } : {}) };
}
/** Every repo's last night in one check: red while any night has a red without a file, ok when all are green. */
export function checkNights(nights: NightSource[]): Omit<Result, "id"> {
	const all = nights.map(n => checkNightly(n.night)), bad = all.filter(r => r.fail);
	if (!bad.length) return all.length && all.every(r => !r.skip) ? {} : { skip: true };
	const run = bad.flatMap(r => r.run ?? []).join(" ");
	return { fail: bad.map(r => r.fail).join("; "), ...(run ? { run } : {}) };
}
/** A schedule that started nothing for 32 h, per repo: its owner is told, at most once a day. */
export const checkLate = (repos: { name: string; slug: string }[], late = githubLate): Result[] =>
	repos.map(r => { const text = late(r.slug); return { id: `nightly-late:${r.name}`, repo: r.name, ...(text ? { fail: `${r.name}: ${text}` } : {}) }; });
const nights = () => nightSources(devRepos(), githubNight, kvGet<Nightly | undefined>("nightly", undefined));
/** phi tells its own red or missing night, a pi update that did not go in, and all about its releases (2026-12-30); pix still files the issues of phi's night (nights()). */
export const toldHere = <R extends { name: string }>(repos: R[]): R[] => repos.filter(r => r.name !== "phi");
/** The 4u interval; the default when config.json does not load (the config check names that). */
const roundMs = () => { try { return 1000 * readConfig().foryou.intervalSec; } catch { return 1000 * configDefaults().foryou.intervalSec; } };
/** Two rules, one sample: the first reads it, the second is asked right after. */
function memoryChecks(): Check[] {
	let last: ReturnType<typeof checkMemory> | undefined;
	return [
		{ id: "memory", run: () => { last = undefined; last = checkMemory({ read: readMemory, state: () => kvGet<MemoryState | undefined>("health-memory", undefined), save: st => kvSet("health-memory", st) }); return last.held; } },
		{ id: "memory-critical", run: () => last?.critical ?? { skip: true } },
	];
}
// No check for a signed-out account (brook 2026-12-25): he handles accounts himself, and /account shows it.
export const CHECKS: Check[] = [
	// brook 12-06: a config.json edit that breaks the schema while Phi runs: the running processes keep the last good one; say what to fix.
	{ id: "config", run: () => { const p = configProblem(); if (p) return { fail: `${p}; running sessions keep the last good config, a new one will not start` }; syncConfig(); const e = configEdited(); return e ? { fail: e } : {}; } },
	{ id: "data-home", run: () => fellBack() ? { fail: "a pix from before the switch ran after it and wrote to ~/.phi; pix reads ~/.phi again and nothing is lost. Once no session runs that version: node ~/.pix/live/scripts/own-data.mjs switch (or unswitch, to stay)" } : {} },
	{ id: "sources", run: async () => checkSources((await store()).sourceRows(), Date.now(), limitsOf("sources").hours, readWakeMs()) },
	{ id: "4u-model", run: async () => { const m = (await store()).getMeta("model_error"); return checkModel(m ? JSON.parse(m) : null); } },
	{ id: "4u-daemon", run: async () => checkDaemon({ tick: (await store()).getMeta("tick"), everyMs: roundMs(), wokeAt: readWakeMs() }) },
	{ id: "msgsync", run: () => checkMsgsync({ wokeAt: readWakeMs() }) },
	{ id: "lost-messages", run: () => checkLostMessages() },
	{ id: "old-versions", run: () => checkOldVersions() },
	{ id: "nightly", run: () => checkNights(nightSources(toldHere(devRepos()), githubNight, undefined)) },
	...memoryChecks(),
	{ id: "disk", run: () => checkDisk({ freeBytes: readFreeBytes, hints: started => diskHints(started), swapBytes: readSwapBytes, alerting: () => kvGet<boolean>("health-disk-alert", false) === true, save: a => kvSet("health-disk-alert", a) }) },
];

export async function runChecks(checks: Check[] = CHECKS): Promise<Result[]> {
	const out: Result[] = [];
	for (const c of checks) {
		try { out.push({ id: c.id, ...await c.run() }); }
		catch (e) { out.push({ id: c.id, fail: `check ${c.id} failed to run: ${(e as Error).message}` }); }
	}
	return out;
}

/** Told at most once a day (brook 2026-12-24): their numbers move all the time. A nightly alert is news each time it changes. */
const DAILY = new Set(["memory", "disk", "sources"]);
/** Told each time it happens, once: its numbers move too, but a second time on one day is news (tools 2027-01-01). */
const ONCE = new Set(["memory-critical", "unread-wake"]);

/** A hint for the receiver: owners.json's session for the repo or the check, when it names one. */
function likelyFor(x: Result, owners: () => Owners): string | undefined {
	try { const list = owners(), who = x.repo ? repoOwner(list, x.repo) : checkOwner(list, x.id); return who === list.lead ? undefined : who; } catch { return undefined; }
}
/** Who owns waking a session: phi's session starts it, pix asks for it. By the user's list. */
function wakers(owners: () => Owners): string[] {
	try { const list = owners(); return ["phi", "pix"].filter(r => listsRepo(list, r)).map(r => repoOwner(list, r)); } catch { return []; }
}
export async function applyResults(results: Result[], send: (a: Tell) => Promise<unknown> = tell, owners: () => Owners = readOwners): Promise<{ sent: string[] }> {
	const sent: string[] = [];
	for (const x of results) {
		if (x.skip) continue;
		const likely = x.fail ? likelyFor(x, owners) : undefined;
		try {
			await send({ key: x.id, ...(x.fail ? { text: x.fail } : { fixed: true }), ...(x.run ? { run: x.run } : {}), ...(x.repo || DAILY.has(x.id) ? { daily: true } : {}), ...(ONCE.has(x.id.split(":")[0]!) ? { once: true } : {}), ...(x.down ? { not: x.down, instead: wakers(owners) } : {}), ...(likely ? { likely } : {}) });
			if (x.fail) sent.push(x.id);
		} catch { /* Nobody could be told; try again next run. */ }
	}
	return { sent };
}

/** One run, at most every `everyMs` across all Phi processes (phi.db kv health-run-at). */
export async function healthRun(o: { now?: Date; everyMs?: number; force?: boolean; folder?: string } = {}) {
	// A session still on a release that was deleted cannot start the background work: leave the turn to another one (2026-12-25: 36 lost runs a day).
	if (!existsSync(o.folder ?? dirname(fileURLToPath(import.meta.url)))) return undefined;
	const now = o.now ?? new Date(), last = Number(kvGet("health-run-at", 0)) || 0;
	if (!o.force && now.getTime() - last < (o.everyMs ?? 9 * 60_000)) return undefined;
	kvSet("health-run-at", now.getTime());
	syncState(); // what a session on an older version wrote
	await readGithubNights(devRepos(), now.getTime());
	const results = [...await runChecks(), ...checkLate(toldHere(devRepos())), ...checkSessionMemory(now.getTime()), ...leftJobs(now.getTime()), ...await checkUnreadWakes(now.getTime())];
	for (const { source, night } of nights()) await trackNightly({ nightly: () => night }, source);
	// No list or switched off: /health shows it in red (owners.ts ownersProblem). Anything else is tried again at the next run.
	await handOutIssues().catch(e => { logAdd("health", { at: now.toISOString(), problem: `issues not handed out: ${(e as Error).message}` }); });
	// brook 12-19: /health dev's cache (dev.ts), refreshed here in the background; a failure leaves the last data.
	// Then the /health views are worked out from both and saved (saved-views.ts).
	void Promise.allSettled([import("./dev-store.ts").then(d => d.refreshDev()), indexRun()]).then(() => viewsRun()).catch(() => { /* tried again at the next tick */ });
	return { results, ...await applyResults(results) };
}

// `node plugins/health/runner.ts` runs it once now (and prints what it did).
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\/plugins\//, "/plugins/"))) {
	const STAY_OPEN_MS = 1000; // any period works: it only keeps this command open, as its child processes do not
	// eslint-disable-next-line no-restricted-syntax -- a command, never in a session, so no /reload; cleared when the run ends.
	const up = setInterval(() => {}, STAY_OPEN_MS);
	void healthRun({ force: true }).finally(() => clearInterval(up)).then(r => console.log(JSON.stringify(r, null, 1))).catch(error => { console.error(error); process.exitCode = 1; });
}
