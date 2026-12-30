// For other programs (docs/interface.md): who leads which session. They call this and never open pix's database.
import { locked } from "../shared/index-db.ts";
import { kvGet, kvSet, writable } from "../shared/phidb.ts";
import { phiHome } from "../shared/phi-home.ts";

/** `parents`: session id -> its lead's id, "" = set to none. `times`: when each was set. */
export interface SessionParents { parents: Record<string, string>; times: Record<string, number> }

export const sessionParents = (home = phiHome()): SessionParents =>
	({ parents: kvGet<Record<string, string> | null>("session-parents", {}, home) ?? {}, times: kvGet<Record<string, number> | null>("session-parent-times", {}, home) ?? {} });

/** `fn` is synchronous and only computes: the write lock is held while it runs. It returns the new pair, or undefined for no change. */
export function updateSessionParents(fn: (now: SessionParents) => SessionParents | undefined, home = phiHome()): SessionParents {
	return locked(writable(home), () => {
		const now = sessionParents(home), next = fn(structuredClone(now));
		if (!next) return now;
		kvSet("session-parents", next.parents, home); kvSet("session-parent-times", next.times, home);
		return next;
	});
}
