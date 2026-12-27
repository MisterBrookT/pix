// What phi's accounts panel and the line at the bottom of its sidebar show, for scripts/accounts.mjs (agreed with phi 2026-12-27).
// brook 2026-12-27: "functional, simple, pretty": per account one plain state, what is left, when it is back, which email it
// needs; per provider one line. The words are written here; times are numbers, because the page may be in another time zone.
// `act` is the one mark for "brook must sign in": a renewal that failed once or a check still running is not that.
import { accountRows } from "./account-rows.ts";
import { agySaved, codexDirProblem, currentUsage, inventory, loginEmail, loginState, usage, wrongLogin, type Account, type AccountRow, type Usage } from "./accounts.ts";
import { agyUsage } from "./agy.ts";
import { live } from "./route-decide.ts";
import { evidence, readEvents } from "./route-log.ts";
import { signinOpen } from "./signin.ts";
import { phiHome } from "../shared/phi-home.ts";

type Status = "ok" | "low" | "used" | "signedOut" | "wrongEmail" | "unknown";
interface Window { name: "5h" | "week"; left: number; resetsAt?: number }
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
const time = (t?: string) => { const at = t ? Date.parse(t) : NaN; return Number.isFinite(at) ? at : undefined; };
/** The windows of a reading that are still current: one that was reset after the reading says nothing any more. */
function windowsOf(u: Usage | undefined, now: number): Window[] {
	const { u: x } = currentUsage(u, now);
	return ([["5h", x.fiveHourLeft, x.fiveHourResetsAt], ["week", x.sevenDayLeft, x.sevenDayResetsAt]] as const).flatMap(([name, left, reset]) => {
		const at = time(reset);
		if (left === undefined || (at !== undefined && at <= now && (x.checkedAt ?? 0) < at)) return [];
		return [{ name, left, ...(at !== undefined && at > now ? { resetsAt: at } : {}) }];
	});
}

type Said = Pick<PageRow, "status" | "text" | "act" | "left" | "backAt" | "signedInAs">;
/** Why it needs a sign-in, if it does. */
function loginSaid(r: AccountRow, a: Account | undefined): Said | undefined {
	const wrong = a ? wrongLogin(a) : undefined; // "" = the login cannot be read
	if (wrong) return { status: "wrongEmail", text: "Signed in with another email", act: true, signedInAs: wrong };
	if (r.state === "signedOut" || (wrong !== undefined && r.state !== "unknown")) return { status: "signedOut", text: "Signed out", act: true };
	return a && codexDirProblem(a) ? { status: "signedOut", text: "Needs its own sign-in", act: true } : undefined;
}
/** `limit`: a limit on the whole account is on record until then. */
function quotaSaid(r: AccountRow, windows: Window[], limit: number, now: number): Said {
	const empty = windows.filter(w => w.left <= 0), left = windows.length ? Math.min(...windows.map(w => w.left)) : r.left;
	if (left === 0 || limit > now) {
		const back = Math.max(limit, ...empty.map(w => w.resetsAt ?? 0), left === 0 && !empty.length ? time(r.resetsAt) ?? 0 : 0);
		return { status: "used", text: "Used up", act: false, ...(left !== undefined ? { left } : {}), ...(back > now ? { backAt: back } : {}) };
	}
	if (left === undefined) return { status: "unknown", text: "No reading yet", act: false };
	return { status: left < LOW ? "low" : "ok", text: percent(left), act: false, left };
}
function pageRow(r: AccountRow, a: Account | undefined, limit: number, now: number): PageRow {
	const said = loginSaid(r, a), windows = said ? [] : windowsOf(a ? usage()[a.id] : agyUsage(), now), out = said ?? quotaSaid(r, windows, limit, now);
	const email = a?.email ?? (a ? loginEmail(a) : undefined), ends = a && !said ? loginState(a, now).loginEndsAt : undefined;
	return { id: r.id, label: r.label, provider: r.provider, ...(r.plan ? { plan: r.plan } : {}), ...out, windows, ...(email ? { email } : {}), ...(r.observedAt ? { readAt: r.observedAt } : {}),
		...(ends !== undefined ? { endsAt: ends, endsSoon: ends - now < ENDS_SOON_MS } : {}), ...(signinOpen(r.id, now) ? { signingIn: true } : {}) };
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
	const list = inventory(), limits = live(readEvents(phiHome(), now), evidence(now, agySaved), now).filter(e => e.kind === "limit" && e.scope === "account");
	const accounts = accountRows(now).map(r => pageRow(r, list.find(a => a.id === r.id), Math.max(0, ...limits.filter(e => e.account === r.id).map(e => e.until)), now));
	return { accounts, providers: PROVIDERS.flatMap(p => { const own = accounts.filter(r => r.provider === p); return own.length ? [line(p, own)] : []; }), add: ADDABLE };
}
