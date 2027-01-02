// The Health rules in plain words, and the user's settings for them: ~/.pix/config/health.json, next to owners.json. The code
// measures and has defaults; what counts as too much, who is told and what is switched off is in that file. Example, a made-up name:
//   { "receiver": "main", "send": true, "remindHours": 4, "rules": { "disk": { "belowGB": 20 }, "old-versions": { "on": false } } }
// `receiver`: the one session that gets every alert of Health; it judges and hands on. `send: false`: no alert is sent.
// `server` (may be left out): an address that must answer, e.g. "http://127.0.0.1:8787/api/ping", phi's server.
// A rule with `on: false` is still checked and shown on the Health page, but nobody is told.
// No file, or one that is wrong: the defaults hold, the lead of owners.json gets the alerts, and /health says so in red.
// A name this version does not know is said there too, and the rest counts (2027-01-02: one new line took all of them away on an older version).
import { readFileSync } from "node:fs";
import { ownCopy } from "../shared/phi-home.ts";

type Limits = Record<string, number>;
export interface Rule { id: string; name: string; on: boolean; limits: Limits; say: (l: Limits) => string }
const rule = (id: string, name: string, limits: Limits, say: Rule["say"], on = true): Rule => ({ id, name, on, limits, say });
const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** `id`: the alert's key up to its first ":". */
export const RULES: Rule[] = [
	rule("memory-critical", "Mac memory, critical", {}, () => "macOS says memory is critically short"),
	rule("memory", "Mac memory, short", { minutes: 30 }, l => `Memory stays short for ${n(l.minutes!, "minute")} and does not clear by itself`),
	rule("disk", "Mac disk", { belowGB: 15, clearGB: 17 }, l => `Less than ${l.belowGB} GB free; over again at ${l.clearGB} GB`),
	rule("session-memory", "Session memory", { aboveGB: 1.2, clearGB: 1, minutes: 10 }, l => `A session holds over ${l.aboveGB} GB for ${n(l.minutes!, "minute")}; it ends at about 1.9 GB`),
	rule("build", "Pull request stuck", { minutes: 15 }, l => `A pull request is red, blocked or in conflict for ${n(l.minutes!, "minute")}`),
	rule("nightly", "Nightly tests", {}, () => "A night is red and no test file explains it"),
	rule("nightly-task", "Broken test file", {}, () => "The nightly found a test file that broke; at most 2 a night"),
	rule("nightly-still-open", "Test still broken", { nights: 2 }, l => `A broken test file is not fixed after ${n(l.nights!, "night")}`),
	rule("nightly-late", "Nightly did not run", { hours: 32 }, l => `A repo's nightly has not started for ${n(l.hours!, "hour")}`),
	rule("sources", "4u sources", { hours: 1 }, l => `4u cannot read a chat or mailbox for ${n(l.hours!, "hour")}`),
	rule("4u-model", "4u model", { rounds: 3 }, l => `4u's model step fails ${n(l.rounds!, "round")} in a row with the same error`),
	rule("4u-daemon", "4u stopped", { hours: 1 }, l => `4u finished no round for ${n(l.hours!, "hour")}`),
	rule("msgsync", "Message sync", {}, () => "msgsync's own check says it is late or failing"),
	rule("server", "Server", { minutes: 5 }, l => `The address in health.json's "server" does not answer for ${n(l.minutes!, "minute")}`),
	rule("lost-messages", "Lost messages", { minutes: 30 }, l => `A chat message has not reached its session after ${n(l.minutes!, "minute")}`),
	rule("unread-wake", "Session not woken", { tries: 3 }, l => `A session with unread mail could not be woken in ${l.tries} tries`),
	rule("job-left", "Unheard job", { hours: 1 }, l => `A job ended ${n(l.hours!, "hour")} ago and its session never came back`),
	rule("config", "Config file", {}, () => "config.json has a mistake in it"),
	rule("data-home", "Data folder", {}, () => "An older pix wrote its data in the old folder"),
	rule("old-versions", "Old version", { hours: 1 }, l => `A session runs an old version for ${n(l.hours!, "hour")}`, false),
];
export const ruleOf = (key: string): Rule | undefined => RULES.find(r => r.id === key.split(":")[0]);

export interface Settings { receiver?: string; server?: string; send: boolean; remindHours: number; rules: Record<string, { on: boolean; limits: Limits }>; problem?: string; unknown?: string[] }
class Wrong extends Error {}
type Obj = Record<string, unknown>;
const object = (v: unknown, where: string): Obj => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Wrong(`${where} must be an object`); return v as Obj; };
const flag = (v: unknown, where: string): boolean => { if (typeof v !== "boolean") throw new Wrong(`${where} must be true or false`); return v; };
const amount = (v: unknown, where: string): number => { if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Wrong(`${where} must be a number above 0`); return v; };

const defaults = (): Settings => ({ send: true, remindHours: 4, rules: Object.fromEntries(RULES.map(r => [r.id, { on: r.on, limits: { ...r.limits } }])) });

function readRules(v: unknown, into: Settings["rules"], unknown: string[]): void {
	for (const [id, raw] of Object.entries(object(v, "rules"))) {
		const mine = Object.hasOwn(into, id) ? into[id]! : undefined;
		if (!mine) { unknown.push(`rules.${id} is no rule`); continue; }
		for (const [k, x] of Object.entries(object(raw, `rules.${id}`))) {
			if (k === "on") mine.on = flag(x, `rules.${id}.on`);
			else if (Object.hasOwn(mine.limits, k)) mine.limits[k] = amount(x, `rules.${id}.${k}`);
			else unknown.push(`rules.${id}.${k} is no limit of it`);
		}
	}
	for (const [id, low, high] of [["disk", "belowGB", "clearGB"], ["session-memory", "clearGB", "aboveGB"]] as const)
		if (into[id]!.limits[low]! > into[id]!.limits[high]!) throw new Wrong(`rules.${id}: ${low} must not be above ${high}`);
}

function parse(text: string): Settings {
	const raw = object(JSON.parse(text), "it"), out = defaults(), unknown: string[] = [];
	for (const [k, v] of Object.entries(raw)) {
		if (k === "receiver") { if (typeof v !== "string" || !v.trim()) throw new Wrong("receiver must be a session name"); out.receiver = v.trim(); }
		else if (k === "server") { if (typeof v !== "string" || !/^https?:/.test(v) || !URL.canParse(v)) throw new Wrong("server must be an http address"); out.server = v; }
		else if (k === "send") out.send = flag(v, k);
		else if (k === "remindHours") out.remindHours = amount(v, k);
		else if (k === "rules") readRules(v, out.rules, unknown);
		else unknown.push(`${k} is no setting`);
	}
	if (!out.receiver) throw new Wrong("receiver is missing");
	return unknown.length ? { ...out, unknown } : out;
}

/** Never throws: with a `problem` it is the defaults, without a receiver. */
export function readSettings(file = ownCopy("config/health.json")): Settings {
	try { return parse(readFileSync(file, "utf8")); }
	catch (e) { return { ...defaults(), problem: (e as NodeJS.ErrnoException).code === "ENOENT" ? "health.json is missing" : `health.json: ${(e as Error).message.split("\n")[0]}` }; }
}
/** What an update to an older version set aside (scripts/update.mjs) and that version's own update did not put back. */
export function setAside(file = ownCopy("config/health.aside.json")): string[] {
	try { return (JSON.parse(readFileSync(file, "utf8")) as { path: string[] }[]).map(x => x.path.join(".")); } catch { return []; }
}
export const limitsOf = (id: string): Limits => readSettings().rules[id]!.limits;
