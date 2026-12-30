// Who runs, in which role and under which lead: the chat board's files plus the stored leads (session/api.ts). phi's page draws the
// same board by the same rules: a stored lead wins over who started the session, "" = none; only a desk or a meta makes a group.
import { sessionParents, updateSessionParents } from "../session/api.ts";
import { asleepPeers, board, chatRoot } from "./chat.ts";

export interface BoardSession { id: string; name: string; cwd: string; role?: string; parent?: string; kind?: "subagent"; busy: boolean; /** On an older pix that does not say who started it. */ unsaid?: true }
const LEADS = new Set(["desk", "meta"]);

/** Sleeping sessions count: they come back under the same lead. */
export function boardSessions(root = chatRoot()): BoardSession[] {
	const { parents } = sessionParents();
	return [...board(root), ...asleepPeers(root)].flatMap(p => {
		if (!p.session) return [];
		const set = Object.hasOwn(parents, p.session) ? parents[p.session] : p.parent ?? p.lead, parent = set && set !== p.session ? set : undefined;
		return [{ id: p.session, name: p.name, cwd: p.cwd, busy: p.status === "busy", ...(p.role ? { role: p.role } : {}), ...(parent ? { parent } : {}), ...(p.parent ? { kind: "subagent" as const } : {}), ...(set === undefined ? { unsaid: true as const } : {}) }];
	});
}

export const boardGroups = (all = boardSessions()): { id: string; members: string[] }[] =>
	all.filter(s => LEADS.has(s.role ?? "")).map(l => ({ id: l.id, members: all.filter(s => s.parent === l.id && !s.kind).map(s => s.id) }));

/** Puts `session` under `parent` ("" = nobody). Throws on a loop: a session above itself. */
export function setLead(session: string, parent: string, all = boardSessions()): void {
	updateSessionParents(now => {
		const up = (id: string) => Object.hasOwn(now.parents, id) ? now.parents[id] : all.find(s => s.id === id)?.parent;
		const seen = new Set<string>();
		for (let id: string | undefined = parent; id && !seen.has(id); id = up(id)) {
			if (id === session) throw new Error("a session cannot be its own parent");
			seen.add(id);
		}
		if (now.parents[session] === parent) return undefined;
		return { parents: { ...now.parents, [session]: parent }, times: { ...now.times, [session]: Date.now() } };
	});
}
