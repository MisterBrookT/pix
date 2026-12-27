// One notice when an account signs out, and one before a login ends (brook 2026-12-27: a Claude account had been out for two days
// and nobody told him). phi.db kv "account-notices" = { [id]: { worked?, outSince?, ends? } }.
import type { PageRow } from "./account-page.ts";
import { kvUpdate } from "./store.ts";

/** `worked`: it was usable since its last notice. `outSince`: it needs a sign-in since then. `ends`: the login end that was told. */
interface Told { worked?: boolean; outSince?: number; ends?: number }
export type NoticeRow = Pick<PageRow, "id" | "label" | "provider" | "status" | "act" | "endsAt" | "endsSoon" | "signingIn">;
export interface Notice { title: string; body: string; session: string; tag: string; view: string }

const KEY = "account-notices", DAY = 86_400_000;
/** One refused reading may be the provider's or the network's fault: it counts when it still holds after this long. */
const SURE_MS = 10 * 60_000;
const NAMES = { claude: "Claude", codex: "Codex", google: "Google" };
const inDays = (ms: number) => { const n = Math.ceil(ms / DAY); return n <= 1 ? "within a day" : `in ${n} days`; };

/** Its login ends soon and that was not said yet. The end of one login can move by minutes when it is renewed; a new login ends weeks later. */
const endIsNews = (r: NoticeRow, was: Told) => !!r.endsSoon && r.endsAt !== undefined && Math.abs(r.endsAt - (was.ends ?? 0)) > DAY;
function next(r: NoticeRow, was: Told, now: number): { told: Told; out: boolean; ends: boolean } {
	if (r.signingIn) return { told: was, out: false, ends: false }; // he is at it
	const outSince = r.act ? was.outSince ?? now : undefined, out = !!was.worked && outSince !== undefined && now - outSince >= SURE_MS, ends = endIsNews(r, was);
	const worked = !out && (was.worked || ["ok", "low", "used"].includes(r.status)), end = ends ? r.endsAt : was.ends;
	return { out, ends, told: { ...(worked ? { worked } : {}), ...(outSince ? { outSince } : {}), ...(end ? { ends: end } : {}) } };
}
function noticeOf(out: NoticeRow[], ends: NoticeRow[], now: number): Notice | undefined {
	const all = out.length + ends.length, of = { session: "", tag: "accounts", view: "accounts" }, end = (r: NoticeRow) => inDays(r.endsAt! - now);
	if (!all) return undefined;
	if (all === 1 && out[0]) return { title: `${NAMES[out[0].provider]} is signed out`, body: `${out[0].label} needs a new sign-in.`, ...of };
	if (all === 1) return { title: `${NAMES[ends[0]!.provider]} login ends ${end(ends[0]!)}`, body: `${ends[0]!.label}: sign in again before then.`, ...of };
	return { title: "Accounts need a sign-in", body: [...out.map(r => `${r.label} is signed out.`), ...ends.map(r => `${r.label} ends ${end(r)}.`)].join(" "), ...of };
}
/** What to say now, and remembers that it was said. An account that never worked here (just added, or out before this existed) says nothing. */
export function accountNotice(rows: NoticeRow[], now = Date.now()): Notice | undefined {
	let said: Notice | undefined;
	kvUpdate<Record<string, Told>>(KEY, {}, was => {
		const all = rows.map(r => ({ r, ...next(r, was[r.id] ?? {}, now) }));
		said = noticeOf(all.filter(x => x.out).map(x => x.r), all.filter(x => x.ends).map(x => x.r), now);
		return Object.fromEntries(all.map(x => [x.r.id, x.told]));
	});
	return said;
}
