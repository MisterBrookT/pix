// The account plugin's storage. Everything it keeps (usage readings, health, session accounts, the failure log, the account list, the
// routing rule) goes through here, to one of two places, picked when the extension loads:
//   pix's config.json lists accounts: that list and its routing rule, pix's state file and the state log (phi-host.ts).
//   it lists none: files under <Pi agent dir>/extensions/account (native-store.ts), its config.json with the list and the rule.
// The phone's server has no Pi: hub.ts binds the first itself.
// The binding is on globalThis: Pi loads each extension in its own module graph, and pi-codex/pi-anthropic share this state.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { listsAccounts } from "../shared/config.ts";
import { nativeStore } from "./native-store.ts";
import { phiStore } from "./phi-host.ts";

export interface AccountEntry { id: string; label: string; email?: string; provider?: "claude" | "codex"; configDir?: string; dir?: string; disabled?: boolean }
export interface StateLog {
	mirror(kind: string, subject: string, event: string, fields: Record<string, unknown>, source: string): void;
	emit(kind: string, subject: string, event: string, o?: { part?: string | null; source?: string; ts?: number; root?: string; fields?: Record<string, unknown> }): unknown;
	read(kind: string, subject: string, root?: string): { event?: string; ts: number }[];
	root(): string;
	subjects(kind: string, root?: string): string[];
}
/** The store for accounts listed in pix's config.json. Every part is optional; a missing one means the plain-Pi path. */
export interface AccountHost {
	home: () => string;
	/** The folder for new files, when it is not `home`. */
	own?: () => string;
	kvGet: <T>(key: string, fallback?: T, home?: string) => T;
	kvSet: (key: string, value: unknown, home?: string) => void;
	/** kvGet, fn, kvSet as one step no other process can come between. */
	kvUpdate: <T>(key: string, fallback: T, fn: (current: T) => T) => T;
	logAdd: (kind: string, data: unknown, at?: number, home?: string) => void;
	logRead: (kind: string, since?: number, home?: string) => { at: number; data: unknown }[];
	accounts: () => AccountEntry[];
	writeAccounts: (list: AccountEntry[]) => void;
	configProblem: () => string | undefined;
	routing: () => unknown;
	state: StateLog;
}

const KEY = Symbol.for("pi-extensions.account-host");
const slot = globalThis as { [KEY]?: Partial<AccountHost> };
/** With a Pi, at an extension entry: bind pix's own store when its config lists accounts, else leave the binding as it is (the phone's
 * server and the tools bound theirs directly). With a part: bind exactly that one; `{}` unbinds (tests). */
export function bindAccountHost(from: Pick<ExtensionAPI, "events"> | Partial<AccountHost>): Partial<AccountHost> {
	if ("events" in from) { if (listsAccounts()) slot[KEY] = phiStore(); }
	else if (Object.keys(from).length) slot[KEY] = from as Partial<AccountHost>;
	else delete slot[KEY];
	return slot[KEY] ?? {};
}
export const accountHost = (): Partial<AccountHost> => slot[KEY] ?? {};

/** Where this process keeps the plugin's own files. */
export const ownDir = (): string => accountHost().own?.() ?? dataDir();
export const dataDir = (): string => accountHost().home?.() ?? nativeStore.dir();

export const kvGet = <T>(key: string, fallback?: T, home?: string): T => { const h = accountHost(); return h.kvGet ? h.kvGet<T>(key, fallback, home) : nativeStore.kvGet<T>(key, fallback); };
export const kvSet = (key: string, value: unknown, home?: string): void => { const h = accountHost(); if (h.kvSet) h.kvSet(key, value, home); else nativeStore.kvSet(key, value); };
/** Read, change and write one record so that concurrent processes do not lose each other's change: plain Pi holds the record's lock,
 * Phi one phi.db transaction. `fn` is synchronous and only computes. A host with kvGet and kvSet alone gets a plain get then set. */
export function kvUpdate<T>(key: string, fallback: T, fn: (current: T) => T): T {
	const h = accountHost();
	if (h.kvUpdate) return h.kvUpdate(key, fallback, fn);
	if (h.kvGet && h.kvSet) { const next = fn(h.kvGet<T>(key, fallback)); h.kvSet(key, next); return next; }
	return nativeStore.kvUpdate(key, fallback, fn);
}
export const logAdd = (kind: string, data: unknown, at?: number, home?: string): void => { const h = accountHost(); if (h.logAdd) h.logAdd(kind, data, at, home); else nativeStore.logAdd(kind, data, at); };
export const logRead = (kind: string, since = 0, home?: string): { at: number; data: unknown }[] => { const h = accountHost(); return h.logRead ? h.logRead(kind, since, home) : nativeStore.logRead(kind, since); };

export const readAccounts = (): AccountEntry[] => { const h = accountHost(); return h.accounts ? h.accounts() : nativeStore.accounts(); };
export const writeAccountList = (list: AccountEntry[]): void => { const h = accountHost(); if (h.writeAccounts) h.writeAccounts(list); else nativeStore.writeAccounts(list); };
export const configProblem = (): string | undefined => { const h = accountHost(); return h.configProblem ? h.configProblem() : nativeStore.problem(); };
/** The raw routing section (undefined when none is set): routing-spec.ts checks it and fills the defaults. */
export const readRouting = (): unknown => { const h = accountHost(); return h.routing ? h.routing() : nativeStore.routing(); };
