// A session's default name is its folder's name, and its lead is the session in the nearest folder above
// (agent-config 2026-12-30). What differs is one list in ~/.phi/config.json, `knobs.session.folderExceptions`.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { readKnobs } from "./config.ts";

/** A folder whose session has another name or another lead than the rule gives. Phi's reader cannot check "at least one", so an entry may miss a key. */
export type FolderException = { cwd?: string; name?: string; lead?: string };

export const full = (path: string, home = homedir()) => resolve(path.replace(/^~(?=\/|$)/, home));
/** `path` with links resolved, also when its last folders are not there yet. Pi reports its own cwd this way; a typed one is not. */
export const real = (path: string): string => { try { return realpathSync(path); } catch { const up = dirname(path); return up === path ? path : join(real(up), basename(path)); } };
/** Is `dir` in `top`? The same folder counts. */
export const inside = (dir: string, top: string) => { const r = relative(top, dir); return r === "" || (!r.startsWith("..") && !r.startsWith("/")); };

const exceptions = (): readonly FolderException[] => readKnobs().session.folderExceptions;
/** What the exceptions say about this folder: links followed, several entries for it add up. */
export function exceptionOf(cwd: string, list = exceptions(), home = homedir()): { name?: string; lead?: string } {
	const dir = real(full(cwd, home)), its = list.filter(x => x.cwd && real(full(x.cwd, home)) === dir);
	return { name: its.find(x => x.name)?.name, lead: its.find(x => x.lead)?.lead };
}

/** The folder's own name, links followed. */
export const folderName = (cwd: string, home = homedir()) => basename(real(full(cwd, home))) || "pi";

type Row = { name: string; session?: string; cwd?: string };
/** The lead by folder: the exception's, else the session in the nearest folder above; of several there `first`, then the shortest name. */
export function leadByFolder<T extends Row>(cwd: string, rows: readonly T[], first?: string, list = exceptions(), home = homedir()): T | undefined {
	const named = exceptionOf(cwd, list, home).lead, chosen = named && rows.find(r => r.name === named);
	if (chosen) return chosen;
	const dir = real(full(cwd, home));
	const above = rows.flatMap(row => { const top = row.cwd && !row.name.includes("/") ? real(full(row.cwd, home)) : dir; return top !== dir && inside(dir, top) ? [{ row, depth: top.length }] : []; });
	const rank = (r: T) => r.session && r.session === first ? 0 : r.name.length;
	return above.sort((a, b) => b.depth - a.depth || rank(a.row) - rank(b.row))[0]?.row;
}
