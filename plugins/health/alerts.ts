// The Health page's two parts (brook 2027-01-01): what happened in the last 7 days, and the rules. What was sent, to whom and when it was
// fixed is read from the chat log, where every alert already is, so nothing is stored twice; what nobody was told is in tell.ts quietRows.
// "Handed to" is only said when the one who got the alert sent a message with "Alert (<key>)" in it to someone else.
import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { holdersOf } from "../chat/alert.ts";
import { chatRoot, find } from "../chat/chat.ts";
import { jobsRoot } from "../job/disk.ts";
import { kvGet } from "../shared/phidb.ts";
import { readOwners } from "./owners.ts";
import { readSettings, RULES, ruleOf, type Settings } from "./settings.ts";
import { HEALTH, quietRows, type Quiet } from "./tell.ts";
import type { Section } from "./view.ts";

const DAYS = 7;
const DAY = 86_400_000, CHUNK = 1 << 20;
interface Msg { at: number; from: string; to: string; text: string }
/** `state`: open, fixed, or told: a message about something that has no end of its own. `to` is empty when it is only on the page. */
interface Happened { key: string; name: string; from: string; to: string; at: number; text: string; state: "open" | "fixed" | "told"; over?: number; handed?: { to: string; at: number } }
interface RuleRow { id: string; name: string; text: string; on: boolean; times: number }
export interface AlertsData { days: number; receiver: string; problem?: string; happened: Happened[]; others: Happened[]; rules: RuleRow[] }

const stamp = (ms: number) => new Date(ms).toLocaleString("sv-SE");
/** The log's messages from `since` on, oldest first. The file is long: it is read from its end. */
export function messagesSince(since: number, file = join(chatRoot(), "log.md")): Msg[] {
	let fd: number; try { fd = openSync(file, "r"); } catch { return []; }
	const HEAD = /^### (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d), (\S+) → (\S+)$/gm, from = stamp(since);
	try {
		const { size } = fstatSync(fd);
		for (let n = Math.min(size, CHUNK); ; n = Math.min(size, n * 2)) {
			const b = Buffer.alloc(n); readSync(fd, b, 0, n, size - n);
			const text = b.toString("utf8"), heads = [...text.matchAll(HEAD)];
			if (n < size && !(heads[0] && heads[0][1]! < from)) continue;
			return heads.map((h, i) => ({ stamp: h[1]!, from: h[2]!, to: h[3]!, text: text.slice(h.index + h[0].length, heads[i + 1]?.index).trim() }))
				.filter(m => m.stamp >= from).map(({ stamp: at, ...m }) => ({ ...m, at: Date.parse(at.replace(" ", "T")) }));
		}
	} finally { closeSync(fd); }
}

const SENT = /^Alert \((.+?)\), yours to handle: (.*)/, FIXED = /^Alert fixed \((.+?)\): /;
/** Given as work, with an issue of its own: no alert. */
const isTask = (key: string) => key.startsWith("issue:");
/** A check of another program, or one Health no longer has, by its key: "merge-gate" is "Merge gate". */
const names = (key: string) => ruleOf(key)?.name ?? key.split(":")[0]!.replaceAll("-", " ").replace(/^./, c => c.toUpperCase());

const has = (row: Happened, name: string) => row.to.split(", ").includes(name);
const handsOn = (m: Msg, row: Happened) => !row.handed && m.to !== row.from && has(row, m.from) && !has(row, m.to) && m.text.includes(`Alert (${row.key})`);
/** One row per time something went wrong: from the first message until "fixed"; what was sent again in between is the same row. */
function episodes(msgs: Msg[]): Happened[] {
	const rows: Happened[] = [], open = new Map<string, Happened>();
	for (const m of msgs) {
		const s = SENT.exec(m.text), f = s ? null : FIXED.exec(m.text);
		if (s && !isTask(s[1]!)) {
			const key = s[1]!, id = `${m.from}\n${key}`, was = open.get(id);
			if (was) { was.text = s[2]!; if (!has(was, m.to)) was.to += `, ${m.to}`; }
			else { const row: Happened = { key, name: names(key), from: m.from, to: m.to, at: m.at, text: s[2]!, state: "told" }; open.set(id, row); rows.push(row); }
		} else if (f) {
			const id = `${m.from}\n${f[1]!}`, was = open.get(id);
			if (was) { was.state = "fixed"; was.over = m.at; open.delete(id); }
		} else if (!s) for (const row of open.values()) if (handsOn(m, row)) row.handed = { to: m.to, at: m.at };
	}
	return rows;
}

/** What the page alone knows: rules that are off, and ends without a note. */
function withQuiet(rows: Happened[], quiet: Quiet[], since: number): Happened[] {
	const out = [...rows], last = (key: string, at: number) => out.filter(r => r.from === HEALTH && r.key === key && r.at <= at && r.state !== "fixed").at(-1);
	for (const q of quiet) {
		const was = last(q.key, q.at);
		if (q.over) { if (was) { was.state = "fixed"; was.over = q.at; } }
		else if (was && !was.to) was.text = q.text ?? "";
		else out.push({ key: q.key, name: names(q.key), from: HEALTH, to: "", at: q.at, text: q.text ?? "", state: "open" });
	}
	return out.filter(r => (r.over ?? Date.now()) >= since);
}

/** Is it still so? A build alert from before 2027-01-01 was never ended, so the scan's own rows say it. */
function stillOpen(key: string): boolean {
	const build = /^build:(.+):(\w+)$/.exec(key), job = /^job-left:(.+)$/.exec(key);
	if (job && !existsSync(join(jobsRoot(), job[1]!))) return false; // its folder is cleared away: nothing left to tell
	if (build) { const row = (kvGet<Record<string, { state?: string; sent?: boolean }>>("build-scan", {}))[build[1]!]; return !!row?.sent && row.state?.split(":")[1] === build[2]; }
	const task = /^nightly-task:(.+)$/.exec(key);
	if (task) return kvGet<{ file: string; since?: string }[]>("health-nightly-issues", []).some(r => r.file === task[1] && !!r.since);
	return holdersOf(key).length > 0;
}
const ENDS = new Set(["build", "nightly-task", "job-left"]);
/** Said once, about something that has no end of its own. */
const ONCE = new Set(["nightly-still-open"]);
function settle(row: Happened): Happened {
	if (row.state !== "told" || ONCE.has(row.key)) return row;
	return { ...row, state: stillOpen(row.key) ? "open" : ENDS.has(row.key.split(":")[0]!) ? "fixed" : "told" };
}

/** What is wrong with the way alerts travel, in words; undefined when all is well. */
export function alertsProblem(s: Settings = readSettings(), known: (name: string) => boolean = n => typeof find(n) === "string"): string | undefined {
	if (!s.send) return "health alerts are switched off in health.json (send: false)";
	const why = s.problem ?? (s.receiver && !known(s.receiver) ? `health.json: no session named ${s.receiver}` : undefined);
	if (!why) return undefined;
	try { return `${why}; health alerts go to ${readOwners().lead}`; } catch (e) { return `health alerts go to nobody: ${why}, ${(e as Error).message}`; }
}

export function alertsData(now = Date.now(), o: { msgs?: Msg[]; quiet?: Quiet[]; settings?: Settings } = {}): AlertsData {
	const since = now - DAYS * DAY, s = o.settings ?? readSettings(), problem = alertsProblem(s);
	const all = withQuiet(episodes(o.msgs ?? messagesSince(since)), o.quiet ?? quietRows(), since).map(settle).sort((a, b) => Number(b.state === "open") - Number(a.state === "open") || b.at - a.at);
	const happened = all.filter(r => r.from === HEALTH);
	let receiver = s.receiver ?? ""; try { receiver ||= readOwners().lead; } catch { /* nobody: `problem` says it */ }
	return { days: DAYS, receiver, ...(problem ? { problem } : {}), happened, others: all.filter(r => r.from !== HEALTH),
		rules: RULES.map(r => ({ id: r.id, name: r.name, text: r.say(s.rules[r.id]!.limits), on: s.send && s.rules[r.id]!.on, times: happened.filter(h => ruleOf(h.key)?.id === r.id).length })) };
}

const when = (at: number) => stamp(at).slice(5, 16);
const outcome = (h: Happened) => h.state === "fixed" ? `fixed${h.over ? ` ${when(h.over)}` : ""}` : h.state;
const who = (h: Happened) => h.to ? `sent to ${h.to}${h.handed ? `, handed to ${h.handed.to}` : ""}` : "only on this page";
/** For the terminal as text; the page draws `data`. */
export function alertsSections(d: AlertsData): Section[] {
	const line = (h: Happened) => `${when(h.at)}  ${h.name}: ${h.text.slice(0, 140)}  (${who(h)}; ${outcome(h)})`;
	return [
		{ title: "What happened", ...(d.problem ? { red: true } : {}), lines: [...(d.problem ? [`✗ ${d.problem}`] : []), ...(d.happened.length ? d.happened.map(line) : [`Nothing in the last ${d.days} days`]), ...(d.others.length ? ["", `From other programs: ${d.others.length}`] : [])], data: d },
		{ title: "The rules", table: { head: ["rule", "when", "told", `${d.days} days`], rows: d.rules.map(r => [r.name, r.text, r.on ? "yes" : "page only", `${r.times}×`]) } },
	];
}
