// Each account as facts for phi, which owns Settings > Accounts (agreed 2026-12-28): `scripts/accounts.mjs facts`. No page words and never a
// token. account-page.ts writes today's page from the same facts until phi has taken over the rows.
import { accountRows } from "./account-rows.ts";
import { agySaved, codexDirProblem, currentUsage, inventory, loginEmail, loginState, usage, wrongLogin, type Account, type AccountRow, type Usage } from "./accounts.ts";
import { agyUsage } from "./agy.ts";
import { live } from "./route-decide.ts";
import { evidence, readEvents } from "./route-log.ts";
import { phiHome } from "../shared/phi-home.ts";

export interface Window { name: "5h" | "week"; left: number; resetsAt?: number }
export interface AccountFact {
	provider: AccountRow["provider"];
	/** All but `ok` and `unknown` need a sign-in. `needsOwnFolder`: a Codex account in the shared ~/.codex, or one login in two accounts. */
	state: "ok" | "unknown" | "signedOut" | "wrongEmail" | "needsOwnFolder";
	/** Nothing left, or a request hit a limit on the whole account; `backAt`: until then, when that is known. */
	used?: true; backAt?: number;
	/** Only windows that are still current; `left` is the tightest. None when it needs a sign-in. */
	windows: Window[]; left?: number; readAt?: number;
	/** The email it must be signed in as, else the one it is; `signedInAs`: the wrong one it has now. */
	email?: string; signedInAs?: string;
	plan?: string; endsAt?: number;
	/** Why, short, for a log. */
	problem?: string;
}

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
/** Why it needs a sign-in, if it does. */
function loginOut(r: AccountRow, a: Account | undefined): Pick<AccountFact, "state" | "signedInAs"> | undefined {
	const wrong = a ? wrongLogin(a) : undefined; // "" = the login cannot be read
	if (wrong) return { state: "wrongEmail", signedInAs: wrong };
	if (r.state === "signedOut" || (wrong !== undefined && r.state !== "unknown")) return { state: "signedOut" };
	return a && codexDirProblem(a) ? { state: "needsOwnFolder" } : undefined;
}
/** `limit`: a limit on the whole account is on record until then. */
function quota(r: AccountRow, windows: Window[], limit: number, now: number): Pick<AccountFact, "state" | "used" | "backAt" | "left"> {
	const empty = windows.filter(w => w.left <= 0), left = windows.length ? Math.min(...windows.map(w => w.left)) : r.left, known = left !== undefined ? { left } : {};
	if (left !== 0 && limit <= now) return { state: left === undefined ? "unknown" : "ok", ...known };
	const back = Math.max(limit, ...empty.map(w => w.resetsAt ?? 0), left === 0 && !empty.length ? time(r.resetsAt) ?? 0 : 0);
	return { state: "ok", used: true, ...known, ...(back > now ? { backAt: back } : {}) };
}
function fact(r: AccountRow, a: Account | undefined, limit: number, now: number): AccountFact {
	const out = loginOut(r, a), windows = out ? [] : windowsOf(a ? usage()[a.id] : agyUsage(), now);
	const email = a?.email ?? (a ? loginEmail(a) : undefined), endsAt = a && !out ? loginState(a, now).loginEndsAt : undefined;
	return { provider: r.provider, ...(out ?? quota(r, windows, limit, now)), windows, ...(r.observedAt ? { readAt: r.observedAt } : {}), ...(email ? { email } : {}),
		...(r.plan ? { plan: r.plan } : {}), ...(endsAt !== undefined ? { endsAt } : {}), ...(r.problem ? { problem: r.problem } : {}) };
}

/** Every account that is not switched off, in the list's order, Google last. */
export function accountFacts(now = Date.now()): (AccountFact & { id: string; label: string })[] {
	const list = inventory(), limits = live(readEvents(phiHome(), now), evidence(now, agySaved), now).filter(e => e.kind === "limit" && e.scope === "account");
	return accountRows(now).map(r => ({ id: r.id, label: r.label, ...fact(r, list.find(a => a.id === r.id), Math.max(0, ...limits.filter(e => e.account === r.id).map(e => e.until)), now) }));
}
