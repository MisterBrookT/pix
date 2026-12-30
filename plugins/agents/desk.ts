// The desk: one session above every meta session, for overall status talks (docs/agents.md, The desk).
// phi.db kv `desk` {session, was}: `session` is the desk now ("" = none), `was` the one before, so the metas it led move.
// Exactly one desk: `/session desk` claims it; the session that held it notices (its next prompt, or the tick) and goes
// back to plain pi. The stored leads (chat/sessions.ts, which phi's page reads too) put the meta
// sessions under the desk (linkMetas: every meta, always; dangling parents repaired; parentless sessions in a meta's area
// go under that meta); when a session becomes meta, itself if it has no parent.
import { homeRefusal } from "../shared/phi-home.ts";
import { kvGet, kvSet } from "../shared/phidb.ts";
import { boardSessions, setLead, type BoardSession } from "../chat/sessions.ts";

import { DESK, META } from "./desk-roles.ts";
const KEY = "desk";

interface DeskState { session?: string; was?: string; at?: number }
const read = (): DeskState => { try { return kvGet<DeskState>(KEY, {}) ?? {}; } catch { return {}; } };
/** The desk session's id, or undefined. */
export const deskNow = (): string | undefined => read().session || undefined;
/** Make `id` the desk; returns the session that led the metas before (the old desk), if any. */
export function claimDesk(id: string): string | undefined {
	const s = read(), old = s.session || s.was;
	kvSet(KEY, { session: id, was: old && old !== id ? old : undefined, at: Date.now() });
	return old && old !== id ? old : undefined;
}
/** `id` stops being the desk (it took another role); the metas keep their link until a new desk takes them. */
export function leaveDesk(id: string): void {
	if (read().session === id) kvSet(KEY, { session: "", was: id });
}

/** When the desk was last claimed (ms), or undefined. */
export const deskClaimedAt = (): number | undefined => read().at;

const link = (session: string, parent: string): void => {
	const refusal = homeRefusal();
	if (refusal) throw new Error(refusal);
	setLead(session, parent);
};

/** Is `id` a session that runs or sleeps? The chat board says. */
export const isLive = (id: string): boolean => boardSessions().some(s => s.id === id);

/** Is `dir` the folder `area` or inside it? */
const inside = (dir: string, area: string) => !!area && (dir === area || dir.startsWith(area.endsWith("/") ? area : `${area}/`));
/** The meta whose area (its cwd) holds `cwd` most closely; none when two metas share that closest area. */
function areaMeta(metas: BoardSession[], cwd: string): string | undefined {
	const hits = metas.filter(m => m.cwd && inside(cwd, m.cwd)), best = Math.max(...hits.map(m => m.cwd!.length));
	const top = hits.filter(m => m.cwd!.length === best);
	return top.length === 1 ? top[0]!.id : undefined;
}

/** Where a plain session belongs when its parent is missing or dead: its area's meta, else none; undefined = leave it. One that does not say who started it is left: a
 *  guess would be stored for good. */
function placeOf(s: BoardSession, metas: BoardSession[], live: Set<string>): string | undefined {
	if (s.role === META || s.role === DESK || s.kind === "subagent" || s.unsaid || (s.parent && live.has(s.parent))) return undefined;
	const to = (s.cwd && areaMeta(metas, s.cwd)) || "";
	return to === (s.parent ?? "") ? undefined : to;
}

/**
 * brook 12-20/12-21 board rules, run by the desk when it takes the desk and on every tick:
 * - the desk has no parent (one started from another session's bash names that session); it goes first, since a desk
 *   under a meta made linking that meta a loop, which is refused;
 * - every live meta sits under the desk, whatever its parent was (an old desk, a dead claimant, a drag);
 * - a session whose parent is not a live session gets it repaired: under the meta of its area, else no parent;
 * - a plain session with no parent whose cwd is inside a meta's area (the meta's cwd) goes under that meta.
 * One failed link does not stop the rest; all failures are thrown together. Returns how many links it set.
 */
export function linkMetas(desk: string): number {
	const all = boardSessions(), me = all.find(s => s.id === desk), live = new Set(all.map(s => s.id));
	if (!me || me.parent) link(desk, "");
	const metas = all.filter(s => s.role === META && s.id !== desk);
	const moves: [string, string][] = metas.filter(m => m.parent !== desk).map(m => [m.id, desk]);
	for (const s of all) { const to = s.id === desk ? undefined : placeOf(s, metas, live); if (to !== undefined) moves.push([s.id, to]); }
	const failed: string[] = [];
	for (const [id, to] of moves) try { link(id, to); } catch (e) { failed.push(`${id}: ${(e as Error).message}`); }
	if (failed.length) throw new Error(`links not set: ${failed.join("; ")}`);
	return moves.length;
}
/** A session that just became meta goes under the desk, unless it has a parent already. */
export function linkUnderDesk(me: string): boolean {
	const desk = deskNow();
	if (!desk || desk === me) return false;
	const mine = boardSessions().find(s => s.id === me);
	if (mine?.parent) return false;
	link(me, desk);
	return true;
}
