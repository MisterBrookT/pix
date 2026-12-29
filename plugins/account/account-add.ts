// "Add account" of phi's accounts panel (brook 2026-12-27): a row and an empty profile folder; the page then starts the sign-in.
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { addRegistration, inventory, type Account } from "./accounts.ts";

const PROVIDERS = ["claude", "codex"] as const;
type Provider = typeof PROVIDERS[number];
const folder = (provider: Provider, id: string) => join(homedir(), `.${provider}-${id}`);
/** Ids phi or we use for a login that is not in the list: Google's, and phi's OpenCode Go. */
export const RESERVED = ["google-agy", "opencode-go"];
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A free id from the name. A folder that exists is not taken: it may hold a login that something else uses. */
function freeId(provider: Provider, name: string, list: Account[]): string {
	const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || provider;
	for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!list.some(a => same(a.id, id)) && !RESERVED.includes(id) && !existsSync(folder(provider, id))) return id; }
}
/** -> its id, or in plain words why not (then nothing changed). */
export function addAccount(provider: string, name: string): { id: string } | { error: string } {
	const label = name.trim().replace(/\s+/g, " "), list = inventory(), kind = PROVIDERS.find(p => p === provider);
	if (!kind) return { error: "Choose Claude or Codex" };
	if (!label) return { error: "Give the account a name" };
	if (label.length > 40 || /\p{Cc}/u.test(label)) return { error: "Use a name of at most 40 characters" };
	if (list.some(a => same(a.label, label) || same(a.id, label))) return { error: `There is already an account named ${label}` };
	const id = freeId(kind, label, list), dir = folder(kind, id);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	addRegistration({ id, label, provider: kind, ...(kind === "claude" ? { configDir: dir } : { dir }) });
	return { id };
}
