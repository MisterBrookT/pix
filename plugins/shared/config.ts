// pix's settings, hand-edited: in ~/.phi/config.json, shared with phi, until ~/.pix/config.json says `"moved": true`; then there. pix owns `accounts`,
// `routing`, `models`, `foryou`, `agents` and its plugins' knobs; phi owns `remote`, `release`, `inspector` and the knobs `ui`,
// `page` and `reload`. Each checks only its own keys and keeps the rest on a write (tests/shared/config.test.mjs runs both on
// one file).
// Strict for our keys: an unknown key inside one, a wrong value or unreadable JSON is refused with the problem named, never read as "no
// accounts". A key left out takes the default. The keys and defaults live in each plugin's config.ts, listed here.
// Code writes accounts only through writeAccounts. The text is compared on every read, so a hand edit applies at once.
//
// Two files (2026-12-30). pix reads one and keeps its keys in the other equal, so a version that reads the other one finds the same.
// `copied` in ~/.pix/config.json is the hash of pix's keys when both were last equal. It tells who changed what:
//   the file we read changed (by hand, or by an older version's write): it is copied to the other one;
//   the other one changed too: a hand edit in the wrong file. /health names the keys and the right file, and nothing is overwritten.
// Every write holds phi.db's write lock, and each file is replaced in one step, so a crash leaves at most one file behind: the next read
// or health run copies it again.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config as account } from "../account/config.ts";
import type { RoutingSpec } from "../account/routing-rule.ts";
import type { AccountEntry } from "../account/store.ts";
import { config as agents } from "../agents/config.ts";
import { config as chat, type ChatKnobs } from "../chat/config.ts";
import { config as foryou } from "../foryou/config.ts";
import type { ForyouSettings } from "../foryou/defaults.ts";
import { config as health } from "../health/config.ts";
import type { DevRepo } from "../health/dev-repos.ts";
import type { HealthKnobs } from "../health/rules.ts";
import { config as job } from "../job/config.ts";
import type { JobKnobs } from "../job/defaults.ts";
import { config as piAnthropic } from "../pi-anthropic/config.ts";
import { config as phiCodex } from "../pi-codex/config.ts";
import { config as session } from "../session/config.ts";
import { config as subagents } from "../subagents/config.ts";
import type { SubagentKnobs } from "../subagents/defaults.ts";
import { config as update, type UpdateKnobs } from "../update/config.ts";
import { merge, obj, object, pick, str, type ConfigPart, type ModelRef, type Node } from "./config-nodes.ts";
import { locked } from "./index-db.ts";
import { hasPhi, onlyOwn, ownHome, phiHome, settingsHome } from "./phi-home.ts";
import { open, writable } from "./phidb.ts";
import { replaceJson } from "./replace-file.ts";

interface Config {
	knobs: {
		chat: ChatKnobs;
		health: HealthKnobs;
		healthRunner: boolean;
		dev: { repos: DevRepo[]; issueRepo?: string };
		jobs: JobKnobs;
		session: { folderExceptions: { cwd?: string; name?: string; lead?: string }[] };
		subagents: SubagentKnobs;
		update: UpdateKnobs;
	};
	models: Record<string, ModelRef>;
	accounts: AccountEntry[];
	routing: RoutingSpec;
	foryou: ForyouSettings;
	agents: { workflows: boolean };
}

/** Every plugin's config part. */
export const configParts: readonly ConfigPart[] = [account, agents, chat, foryou, health, job, piAnthropic, phiCodex, session, subagents, update];

const model = (role: string) => obj({
	provider: str(/^[a-z][a-z0-9-]*$/, "provider name", "the Pi provider that serves it"),
	family: str(/^[a-z]+$/, "family", "the model family (opus, sonnet, haiku, sol, luna, ...)"),
	version: str(/^(newest|[a-z0-9][a-z0-9.-]*)$/, "\"newest\" or a model id", "\"newest\" = the highest version of the family in Pi's catalog, or one model id"),
}, `the model for ${role}`, true);
const ROLES: Record<string, ModelRef> = Object.assign({}, ...configParts.map(p => p.roles));
const KNOBS: Record<string, Node> = Object.assign({}, ...configParts.map(p => p.knobs));
const MODELS: Record<string, Node> = Object.fromEntries(Object.keys(ROLES).map(r => [r, model(r)]));
const FIELDS: Record<string, Node> = Object.assign({}, ...configParts.map(p => p.fields));

/** The keys pix owns, checked. Anything else at the top, in `knobs` or in `models` is phi's or a plugin's that is not installed. */
function own(raw: unknown): Record<string, unknown> {
	const { knobs, models } = object(raw, "");
	return { ...(knobs === undefined ? {} : { knobs: pick(KNOBS, knobs, "knobs") }), ...(models === undefined ? {} : { models: pick(MODELS, models, "models") }), ...pick(FIELDS, raw, "") };
}
const DEFAULTS = own(configParts.reduce<unknown>((d, p) => merge(d, p.defaults), { models: ROLES })) as unknown as Config;
/** The defaults (a copy). */
export const configDefaults = (): Config => structuredClone(DEFAULTS);

type Raw = Record<string, unknown>;
const only = (from: unknown, keys: Raw): Raw => Object.fromEntries(Object.entries(object(from, "")).filter(([k]) => Object.hasOwn(keys, k)));
/** pix's keys as the file has them, no defaults added. */
function ours(file: Raw): Raw {
	const out = only(file, FIELDS), knobs = only(file.knobs ?? {}, KNOBS), models = only(file.models ?? {}, MODELS);
	return { ...out, ...(Object.keys(knobs).length ? { knobs } : {}), ...(Object.keys(models).length ? { models } : {}) };
}
/** `file` with pix's keys from `from`; every other key stays. */
function withOurs(file: Raw, from: Raw): Raw {
	const rest = (key: string, keys: Raw) => Object.fromEntries(Object.entries((file[key] ?? {}) as Raw).filter(([k]) => !Object.hasOwn(keys, k)));
	const next: Raw = { ...Object.fromEntries(Object.entries(file).filter(([k]) => !Object.hasOwn(FIELDS, k))), ...ours(from) };
	for (const [key, keys] of [["knobs", KNOBS], ["models", MODELS]] as const) {
		const both = { ...rest(key, keys), ...(next[key] === file[key] ? {} : next[key] as Raw) };
		if (Object.keys(both).length) next[key] = both; else delete next[key];
	}
	return next;
}
/** One line per setting, in a fixed order: "knobs.jobs" -> its JSON. */
function lines(file: Raw): Map<string, string> {
	const sorted = (v: unknown): unknown => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => [k, sorted(x)])) : v;
	const { knobs = {}, models = {}, ...top } = ours(file), under = (name: string, o: unknown) => Object.entries(o as Raw).map(([k, v]) => [`${name}.${k}`, v] as const);
	return new Map([...Object.entries(top), ...under("knobs", knobs), ...under("models", models)].map(([k, v]) => [k, JSON.stringify(sorted(v))] as const).sort(([a], [b]) => a < b ? -1 : 1));
}
const hash = (file: Raw) => createHash("sha256").update(JSON.stringify([...lines(file)])).digest("hex").slice(0, 16);

/** A raw config object, our keys checked and merged over the defaults. Throws naming the first bad key. */
export function parseConfig(raw: unknown): Config {
	const c = merge(DEFAULTS, own(raw)) as Config;
	c.accounts = c.accounts.map((a, i) => {
		if (!a.id) throw new Error(`config.json accounts[${i}].id: missing`);
		return { ...a, label: a.label ?? a.id };
	});
	return c;
}

const configPath = (h: string) => join(h === phiHome() ? settingsHome() : h, "config.json");
type Loaded = { path: string; text?: string; file: Record<string, unknown>; config?: Config; error?: string };
let cache: Loaded | undefined;
/** The last config that loaded, per path: a typo made while a session runs keeps it (the health check names the problem). */
const lastGood = new Map<string, Config>();

/** The file's text; undefined when there is none. A link to a missing file is an error. */
function readText(path: string): string | undefined {
	try { return readFileSync(path, "utf8"); }
	catch (e) {
		const { code, message } = e as NodeJS.ErrnoException;
		if (code === "ENOENT" && !lstatSync(path, { throwIfNoEntry: false })) return undefined;
		throw new Error(`${path}: ${code ?? message}`);
	}
}
function parseText(path: string, text = "{}"): Record<string, unknown> {
	try { return JSON.parse(text) as Record<string, unknown>; } catch { throw new Error(`${path} is not valid JSON`); }
}
function load(h: string): Loaded {
	// phidb.ts drops the mark `moved` when an older version ran after it was set: that must be known before the file is chosen.
	if (h === phiHome() && hasPhi() && settingsHome() === ownHome()) try { open(); } catch { /* the settings load without the state */ }
	const path = configPath(h);
	let text: string | undefined, file: Record<string, unknown> = {};
	try {
		text = readText(path);
		if (cache?.path === path && cache.text === text && (cache.config || text !== undefined)) return cache;
		file = parseText(path, text);
		const config = parseConfig(file);
		lastGood.set(path, config);
		cache = { path, text, file, config };
		if (h === phiHome()) try { syncConfig(); } catch { /* the health run tries again and names it */ }
	} catch (e) { cache = { path, text, file, error: (e as Error).message }; }
	return cache;
}

/** The config, typed and complete. A file that is unreadable or has a bad key throws, unless this process already loaded a
 * good one (then that one holds until the file is fixed; configProblem() names the problem). */
export function readConfig(h = phiHome()): Config {
	const c = load(h), config = c.config ?? lastGood.get(c.path);
	if (!config) throw new Error(c.error);
	return config;
}
/** Does config.json list accounts? A file that is not JSON counts as yes: it is then named as broken, never read as "no accounts". */
export function listsAccounts(h = phiHome()): boolean {
	const c = load(h);
	return Object.hasOwn(c.file, "accounts") || (!!c.error && !Object.keys(c.file).length);
}
/** The plugins' knobs, or the defaults when the file does not load: a typo in it never stops a session (configProblem names it). */
export const readKnobs = (): Config["knobs"] => { try { return readConfig().knobs; } catch { return configDefaults().knobs; } };
const twoFiles = () => {
	const own = join(ownHome(), "config.json"), old = join(phiHome(), "config.json"), read = configPath(phiHome());
	return { own, old, read, other: read === own ? old : own };
};
/** Make the file pix does not read equal in pix's keys, unless it was edited by hand. */
export function syncConfig(): void {
	if (onlyOwn()) return; // the file in ~/.phi is not ours to write any more
	const { own, old, read, other } = twoFiles();
	const state = () => {
		const a = readText(read), b = readText(other), from = parseText(read, a), to = parseText(other, b), copied = (read === own ? from : to).copied;
		return { from, to, missing: b === undefined, nothing: a === undefined, same: hash(from) === hash(to), marked: copied === hash(from), edited: b !== undefined && hash(to) !== copied };
	};
	const idle = (s: ReturnType<typeof state>) => s.nothing || (s.same ? s.marked && !s.missing : s.edited);
	if (idle(state())) return;
	locked(writable(), () => {
		const s = state(); // again, now that nobody else writes
		if (idle(s)) return;
		parseConfig(s.from); // a broken file is never copied
		const copied = hash(s.from), put = (path: string, file: Raw) => replaceJson(path, path === own ? { ...file, copied } : file);
		if (!s.same || s.missing) put(other, withOurs(s.to, s.from));
		if (read === own && !s.marked) put(own, s.from);
		else if (s.same && !s.missing) put(own, s.to);
	});
}
/** pix's keys that are not the same in both files, after a sync: hand edits in the file that is not read. */
export function configDiffers(): string[] {
	if (onlyOwn()) return [];
	const { read, other } = twoFiles(), b = readText(other);
	if (b === undefined) return [];
	const x = lines(parseText(read, readText(read))), y = lines(parseText(other, b));
	return [...new Set([...x.keys(), ...y.keys()])].filter(k => x.get(k) !== y.get(k)).sort();
}
/** PLAN step 12b: ~/.pix/config.json gets or loses `"moved": true`. Both files are the same in pix's keys, else it throws. The caller holds the write
 * lock and has called syncConfig() before it. */
export function setSettingsMoved(on: boolean): void {
	const { own, read } = twoFiles(), keys = configDiffers();
	if (keys.length) throw new Error(`${configEdited()}. Nothing was changed`);
	const text = readText(own);
	if (text === undefined && readText(read) === undefined && !on) return;
	const { moved: _was, ...file } = parseText(own, text);
	replaceJson(own, on ? { ...file, moved: true } : file);
}
/** PLAN step 14: ~/.pix/config.json gets or loses `"only": true`. After it is gone the caller runs syncConfig(), and ~/.phi's file follows again. */
export function setSettingsOnly(on: boolean): void {
	const { own } = twoFiles(), keys = on ? configDiffers() : [];
	if (keys.length) throw new Error(`${configEdited()}. Nothing was changed`);
	const { only: _was, ...file } = parseText(own, readText(own));
	if (on && file.moved !== true) throw new Error("pix still reads its settings in ~/.phi: `own-data.mjs switch` comes first");
	replaceJson(own, on ? { ...file, only: true } : file);
}
/** What /health says about them. */
export function configEdited(): string | undefined {
	const keys = configDiffers(), { read, other } = twoFiles();
	return keys.length ? `${keys.join(", ")} differ${keys.length === 1 ? "s" : ""} in ${other}, which pix does not read: make the change in ${read}, then make both the same` : undefined;
}
/** The problem with our keys in config.json, or undefined when they load. */
export const configProblem = (h = phiHome()): string | undefined => load(h).error;

/** The one code write of settings: the account list `change` returns (checked first; undefined = no change), every other key as the file has
 * it. `change` gets the list as saved now, is synchronous and only computes: the write lock is held. Returns the list as saved. */
export function updateAccounts(change: (now: AccountEntry[]) => AccountEntry[] | undefined, h = phiHome()): AccountEntry[] {
	const write = (): AccountEntry[] => {
		const c = load(h);
		if (c.error || !c.config) throw new Error(`${c.error}; fix it, nothing was changed`);
		const now = c.config.accounts, accounts = change(structuredClone(now));
		if (!accounts) return structuredClone(now);
		const next = { ...c.file, accounts }, { accounts: saved } = parseConfig(next), ids = saved.map(a => a.id);
		if (new Set(ids).size < ids.length) throw new Error("accounts: two have the same id; nothing was changed");
		replaceJson(c.path, next);
		return saved;
	};
	if (h !== phiHome()) return write();
	load(h); // syncs, if it must, before the lock
	const saved = locked(writable(), write);
	syncConfig();
	return saved;
}
export const writeAccounts = (accounts: AccountEntry[], h = phiHome()): void => { updateAccounts(() => accounts, h); };
