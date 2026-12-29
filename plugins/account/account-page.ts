// What phi's accounts panel and the line at the bottom of its sidebar show, for scripts/accounts.mjs (agreed with phi 2026-12-27).
// brook 2026-12-27: "functional, simple, pretty": per account one plain state, what is left, when it is back, which email it
// needs; per provider one line. The words are written here; times are numbers, because the page may be in another time zone.
// `act` is the one mark for "brook must sign in": a renewal that failed once or a check still running is not that.
import { accountFacts, type AccountFact, type Window } from "./account-facts.ts";
import type { AccountRow } from "./accounts.ts";
import { signinOpen } from "./signin.ts";

type Status = "ok" | "low" | "used" | "signedOut" | "wrongEmail" | "unknown";
export interface PageRow extends Pick<AccountRow, "id" | "label" | "provider" | "plan"> {
	status: Status; text: string; act: boolean; left?: number; backAt?: number; email?: string; signedInAs?: string;
	windows: Window[]; readAt?: number; endsAt?: number; endsSoon?: boolean; signingIn?: boolean;
}
export interface ProviderLine { provider: AccountRow["provider"]; name: string; status: Status; text: string; left?: number; backAt?: number; act: boolean; out: number }

const NAMES = { claude: "Claude", codex: "Codex", google: "Google" } as const;
const PROVIDERS = Object.keys(NAMES) as AccountRow["provider"][];
/** The providers an account can be added for. Google's login is agy's own: there is one. */
export const ADDABLE = (["claude", "codex"] as const).map(provider => ({ provider, name: NAMES[provider] }));
/** Under this much left the line turns amber. */
const LOW = 20;
/** A Claude login ends about 30 days after its sign-in; from this long before, it is said. */
const ENDS_SOON_MS = 3 * 86_400_000;

const percent = (left: number) => `${left > 0 ? Math.max(1, Math.round(left)) : 0}% left`;
/** What needs a sign-in, in words. */
const OUT = { signedOut: "Signed out", wrongEmail: "Signed in with another email", needsOwnFolder: "Needs its own sign-in" } as const;
type Said = Pick<PageRow, "status" | "text" | "act">;
function said(f: AccountFact): Said {
	if (f.state === "signedOut" || f.state === "wrongEmail" || f.state === "needsOwnFolder") return { status: f.state === "wrongEmail" ? "wrongEmail" : "signedOut", text: OUT[f.state], act: true };
	if (f.used) return { status: "used", text: "Used up", act: false };
	if (f.left === undefined) return { status: "unknown", text: "No reading yet", act: false };
	return { status: f.left < LOW ? "low" : "ok", text: percent(f.left), act: false };
}
function pageRow({ state: _state, used: _used, problem: _problem, ...f }: ReturnType<typeof accountFacts>[number], words: Said, now: number): PageRow {
	return { ...f, ...words, ...(f.endsAt !== undefined ? { endsSoon: f.endsAt - now < ENDS_SOON_MS } : {}), ...(signinOpen(f.id, now) ? { signingIn: true } : {}) };
}

/** One line per provider: its best account that works now, since that is the one with room; `act` when any of its accounts needs brook. */
function line(provider: AccountRow["provider"], rows: PageRow[]): ProviderLine {
	const works = rows.filter(r => r.status === "ok" || r.status === "low" || r.status === "unknown").sort((a, b) => (b.left ?? -1) - (a.left ?? -1));
	const used = rows.filter(r => r.status === "used").sort((a, b) => (a.backAt ?? Infinity) - (b.backAt ?? Infinity));
	const best = works[0] ?? used[0], out = rows.filter(r => r.act).length, of = { provider, name: NAMES[provider], act: out > 0, out };
	if (!best) return { ...of, status: "signedOut", text: "Sign in" };
	return { ...of, status: best.status, text: best.text, ...(best.left !== undefined ? { left: best.left } : {}), ...(best.backAt ? { backAt: best.backAt } : {}) };
}

export function accountPage(now = Date.now()): { accounts: PageRow[]; providers: ProviderLine[]; add: typeof ADDABLE } {
	const accounts = accountFacts(now).map(f => pageRow(f, said(f), now));
	return { accounts, providers: PROVIDERS.flatMap(p => { const own = accounts.filter(r => r.provider === p); return own.length ? [line(p, own)] : []; }), add: ADDABLE };
}
