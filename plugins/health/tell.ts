// Every alert of Health goes through here (brook 2027-01-01): to one session, the `receiver` in health.json; it judges and hands on.
// An alert that is open stays with the session that has it: no second message, and its "fixed" note goes there. So a new receiver
// gets only what is new. Who has what is chat/alert.ts's own memory (kv `alert-sent`), which an older version reads and writes too.
// What nobody is told (a rule that is off, one that came back on the day it was told, a build that is green again) is kept for the Health page in kv `health-quiet`.
import { AlertError, deliverAlert, forgetAlert, holdersOf, type AlertDeps, type AlertReq } from "../chat/alert.ts";
import { kvGet, kvSet } from "../shared/phidb.ts";
import { readOwners } from "./owners.ts";
import { readSettings, ruleOf, type Settings } from "./settings.ts";

export const HEALTH = "health";
/** `likely`: who probably handles it, a hint for the receiver. `not`: the session it is about, which cannot read it;
 *  `instead`: whom to tell when that one is both the receiver and the lead. */
export interface Tell { key: string; text?: string; fixed?: boolean; run?: string; daily?: boolean; once?: boolean; likely?: string; not?: string; instead?: string[] }
export type Told = { status: "sent" | "unchanged" | "fixed" | "not_open" | "page"; to?: string };
export interface TellDeps extends AlertDeps { settings?: () => Settings; lead?: () => string }

const QUIET = "health-quiet", KEEP_MS = 8 * 86_400_000, HOUR = 3_600_000, DAY = 24 * HOUR;
/** Something no message says. `over`: it ended at `at`. */
export interface Quiet { key: string; at: number; text?: string; over?: true }
export const quietRows = (): Quiet[] => kvGet<Quiet[]>(QUIET, []);
function quiet(row: Quiet): void {
	const rows = quietRows(), last = rows.filter(r => r.key === row.key).at(-1);
	if (row.over ? !last || last.over : last && !last.over && last.text === row.text) return;
	const kept = rows.filter(r => r.at > row.at - KEEP_MS || r === last);
	// Still the same time: its start stays, its words are the newest.
	kvSet(QUIET, last && !last.over && !row.over ? kept.map(r => r === last ? { ...last, text: row.text! } : r) : [...kept, row]);
}

/** It ended and `had` gets no message. */
function endFor(had: { to: string }[], key: string, now: number): void {
	for (const h of had) forgetAlert(h.to, key);
	if (had.length) kvSet(QUIET, [...quietRows().filter(r => r.at > now - KEEP_MS), { key, at: now, over: true }]);
	else quiet({ key, at: now, over: true });
}
/** It ended and nobody gets a message: a pull request that is green, merged or closed. */
export const over = (key: string, now = Date.now()): void => endFor(holdersOf(key), key, now);

const leadOf = () => readOwners().lead;
/** Whom to try, in this order: who has this very alert, the receiver, the lead, `instead`. Throws when nobody is named anywhere. */
function whom(a: Tell, s: Settings, lead: () => string, now: number): string[] {
	const has = holdersOf(a.key).find(h => a.once ? true : a.daily ? now - h.at < DAY : h.text === a.text!.replace(/\s+/g, " ").trim() && (h.run ?? "") === (a.run ?? ""));
	let last: string | undefined; try { last = lead(); } catch (e) { if (!has && !s.receiver) throw e; }
	return [...new Set([has?.to, s.receiver, last, ...a.instead ?? []].filter(x => x !== undefined && x !== a.not))] as string[];
}

async function fixed(a: Tell, now: number, deps: TellDeps): Promise<Told> {
	const had = holdersOf(a.key);
	quiet({ key: a.key, at: now, over: true });
	for (const h of had) {
		try { await deliverAlert({ to: h.to, from: HEALTH, key: a.key, text: a.text ?? "", fixed: true }, deps); }
		catch (e) { if (!(e instanceof AlertError)) throw e; endFor([h], a.key, now); } // that session is gone: nobody to tell
	}
	return had.length ? { status: "fixed", to: had[0]!.to } : { status: "not_open" };
}

/** Tell the one session. Throws when nobody could be told: the caller tries again at its next run. */
export async function tell(a: Tell, deps: TellDeps = {}): Promise<Told> {
	const s = (deps.settings ?? readSettings)(), now = deps.now ?? Date.now();
	if (a.fixed) return fixed(a, now, deps);
	if (!s.send || s.rules[ruleOf(a.key)?.id ?? ""]?.on === false) { quiet({ key: a.key, at: now, text: a.text! }); return { status: "page" }; }
	return send(a, s, now, deps);
}

async function send(a: Tell, s: Settings, now: number, deps: TellDeps): Promise<Told> {
	const hint = `${a.likely ? `Probably for ${a.likely}. ` : ""}To hand it on, start your message with: Alert (${a.key})`;
	const alert: Omit<AlertReq, "to"> = { from: HEALTH, key: a.key, text: a.text!, hint, remindMs: s.remindHours * HOUR, ...(a.run ? { run: a.run } : {}), ...(a.daily ? { daily: true } : {}), ...(a.once ? { once: true } : {}) };
	const names = whom(a, s, deps.lead ?? leadOf, now);
	if (!names.length) { quiet({ key: a.key, at: now, text: a.text! }); return { status: "page" }; } // the only one to tell is the one that is down
	let failed: unknown;
	for (const to of names) {
		try {
			const r = await deliverAlert({ to, ...alert }, deps);
			if (r.status === "unchanged" && !holdersOf(a.key).length) quiet({ key: a.key, at: now, text: a.text! }); // it is back, and nobody hears it
			return { status: r.status, to: r.to };
		}
		catch (e) { failed = e; }
	}
	throw failed;
}
