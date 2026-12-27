// The account rows of phi's Settings page, as data, for scripts/accounts.mjs. Reading them starts no program,
// but for macOS `security` (accounts.ts). Never any token: ids, labels, percents and reasons.
import { homedir } from "node:os";
import { join } from "node:path";
import { inventory, rows, type Account, type AccountRow } from "./accounts.ts";
import { claudeRenewalProblem } from "./claude-renew.ts";
import { renewalProblem } from "./codex-renew.ts";
import { readEvents } from "./route-log.ts";
import { checkPassedAt, pollRefused, signinProblem } from "./signin.ts";
import { phiHome } from "../shared/phi-home.ts";

/** The account rows (data) plus what the failure log and the last sign-in say about each login. */
export function accountRows(now = Date.now()): AccountRow[] {
	const events = readEvents(phiHome(), now);
	const list = inventory();
	return rows(now).map(r => withProblem(loginTrouble(r, list.find(x => x.id === r.id), events), signinProblem(r.id)));
}
const withProblem = (r: AccountRow, more: string | undefined): AccountRow => more ? { ...r, problem: r.problem ? `${r.problem}; ${more}` : more } : r;
/** The row with what says it needs a new login: a refused login since its last good reading or passed check, or a Codex
 * login phi could not renew. */
function loginTrouble(r: AccountRow, a: Account | undefined, events: ReturnType<typeof readEvents>): AccountRow {
	if (!a) return r;
	// brook 12-18: an account whose last answer was a refused login needs signing in too. brook 12-19 (acme-3 showed
	// "stale" with no Sign in while its login had expired): so does one the usage poll could not read for a login reason.
	// brook 12-19 (crew kept "login refused 06:32" after a sign-in at 14:57 and a good reading): a good usage reading or
	// a passed sign-in check after the failure clears it.
	const after = Math.max(r.observedAt ?? 0, checkPassedAt(r.id) ?? 0);
	const refused = r.state !== "signedOut" ? authFailed(r, events, after) ?? pollRefused(r.id, after) : undefined;
	if (refused) r = { ...r, state: "signedOut", problem: refused };
	// brook 12-19: a Codex or Claude login phi could not renew needs signing in again.
	return withProblem(r, a.provider === "codex" ? renewalProblem(r.id) : claudeRenewalProblem(r.id));
}
/** Its last outcome was a refused login (a 401/403 answer or an `auth` route event, whichever is newer): "login refused <date>". */
function authFailed(r: AccountRow, events: ReturnType<typeof readEvents>, after = 0): string | undefined {
	const ev = events.filter(e => e.account === r.id && e.at > after).sort((x, y) => y.at - x.at)[0], lr = r.lastResponse && r.lastResponse.at > after ? r.lastResponse : undefined;
	const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
	if (ev && (!lr || ev.at > lr.at)) return ev.kind === "auth" ? `login refused ${day(ev.at)}` : undefined;
	return lr && (lr.status === 401 || lr.status === 403) ? `login refused ${day(lr.at)} (HTTP ${lr.status})` : undefined;
}
