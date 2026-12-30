// What a saved session's file says about it: where it is, its folder, its role and its lead. Restart and wake both start from this.
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { read } from "../shared/event-log.ts";
import { kvGet } from "../shared/phidb.ts";
import { remoteSessionsDir, sessionFileById, sessionIdOf } from "../shared/session-file.ts";
import { sessionRole } from "../shared/session-role.ts";

export type Identity = { role?: string; parent?: string };
export type Saved = Identity & { file: string; cwd: string };
/** The session's chat file is gone, so there is nothing to start. */
export class NoSavedSession extends Error {}

// A name match wins; else read only the first line of each file and match the header id (names can carry another id).
export async function findSessionFile(id: string, sessionsDir?: string): Promise<string | undefined> {
	const dir = sessionsDir ?? remoteSessionsDir();
	const named = await sessionFileById(id, dir);
	if (named) return named;
	let subs: string[] = [];
	try { subs = await readdir(dir); } catch { return undefined; }
	for (const sub of subs) {
		if (sub.startsWith(".")) continue;
		let names: string[] = [];
		try { names = await readdir(join(dir, sub)); } catch { continue; }
		for (const n of names) {
			if (!n.endsWith(".jsonl")) continue;
			const f = join(dir, sub, n);
			if (await sessionIdOf(f) === id) return f;
		}
	}
	return undefined;
}

// Read only role entries, not a whole long conversation into memory. Check that --session can resume before stopping Pi.
export async function savedIdentity(id: string): Promise<Saved> {
	const agentDir = process.env.PI_CODING_AGENT_DIR;
	const file = await findSessionFile(id, process.env.PI_CODING_AGENT_SESSION_DIR ?? (agentDir ? join(agentDir, "sessions") : undefined));
	if (!file) throw new NoSavedSession(`No saved session file for ${id}: no file name or header id matches.`);
	const handle = await open(file);
	let role: string | undefined, headerCwd: string | undefined, header = false;
	try {
		for await (const line of handle.readLines()) {
			if (!header) {
				const first = JSON.parse(line) as { id?: string; cwd?: string };
				if (first.id !== id) throw new Error(`Wrong session header: ${file}`);
				headerCwd = typeof first.cwd === "string" ? first.cwd : undefined;
				header = true;
			} else if (line.includes('"phi-agent"')) role = sessionRole([JSON.parse(line)], role);
		}
	} finally { await handle.close(); }
	if (!header || !headerCwd) throw new Error(`Session ${id} has no saved cwd in ${file}.`);
	const parents = kvGet<Record<string, string>>("session-parents", {});
	const parent = parents[id] ?? read("session", id).findLast(e => e.event === "started")?.parent;
	return { role, parent: typeof parent === "string" && parent || undefined, file, cwd: headerCwd };
}
