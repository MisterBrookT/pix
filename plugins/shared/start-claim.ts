// One start per session: whoever starts an existing session takes ~/.pi/agent/run/start-<session id> first. phi's server
// follows the same rules in its own code; only the file is shared. It counts by age: a starter may exit right after the start.
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CLAIM_MS = 120_000;
const TAKE_MS = 10_000;
const agentDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
/** `id` is the full session id, never a file or a short id: both sides must name the same file. */
export const claimPath = (id: string, dir = agentDir()) => {
	if (!/^[\w-]+$/.test(id)) throw new Error(`Not a session id: ${id}`);
	return join(dir, "run", `start-${id}`);
};

const drop = (path: string) => { rmSync(path, { force: true }); };
const age = (path: string, now: number) => { const s = statSync(path, { throwIfNoEntry: false }); return s ? now - s.mtimeMs : undefined; };
function create(path: string, now: number): boolean {
	let fd: number;
	try { fd = openSync(path, "wx", 0o600); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
	try { writeSync(fd, JSON.stringify({ by: "pix", pid: process.pid, at: now })); } finally { closeSync(fd); }
	return true;
}

/** True: you start the session. False: someone else is starting it, which is not an error. */
export function claimStart(id: string, dir?: string, now = Date.now()): boolean {
	const path = claimPath(id, dir), take = `${path}.take`;
	mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
	if (create(path, now)) return true;
	if ((age(path, now) ?? 0) <= CLAIM_MS) return false;
	if ((age(take, now) ?? 0) > TAKE_MS) drop(take);
	if (!create(take, now)) return false;
	try {
		if ((age(path, now) ?? 0) <= CLAIM_MS) return false; // taken over between the two looks
		drop(path);
		return create(path, now);
	} finally { drop(take); }
}

/** The start clearly failed: the next try must not wait. After a timeout keep the claim, the start may have worked. */
export const dropClaim = (id: string, dir?: string) => { drop(claimPath(id, dir)); };

/** The session leaves this process. A claim younger than the process belongs to whoever starts the session next. */
export function endClaim(id: string, reason: string, dir?: string, bornAt = Date.now() - process.uptime() * 1000): void {
	if (reason === "reload") return; // the session goes on running
	const path = claimPath(id, dir), s = statSync(path, { throwIfNoEntry: false });
	if (s && s.mtimeMs < bornAt) drop(path);
}

/** Runs `start` under the claim. False: someone else is starting this session. `running` is asked once the claim is ours, since
 *  another start may have ended between the caller's look and now. The claim stays after a start, until the session ends. */
export async function startOnce(id: string, start: () => Promise<void>, o: { running?: () => Promise<boolean>; dir?: string; now?: number } = {}): Promise<boolean> {
	if (!claimStart(id, o.dir, o.now)) return false;
	try {
		if (await o.running?.()) throw new Error(`session ${id} is already running`);
		await start();
	} catch (e) { dropClaim(id, o.dir); throw e; }
	return true;
}
