// A session that was to be woken for a message and is still down (tools 2027-01-01: the host refused, or its server was just restarting,
// and nothing tried again). chat/wake.ts notes every wake; each Health run looks at those: mail waits, no live process, nobody is starting
// it = wake it again the same way. Mail that was only queued has no such note, and stays.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chatRoot, dirOf, forward, isLive, peerByName } from "../chat/chat.ts";
import { livePiPid } from "../chat/live-session-id.ts";
import { forgetWake, startAsleep, wakesTried, type WakeDeps } from "../chat/wake.ts";
import { CLAIM_MS, claimPath } from "../shared/start-claim.ts";
import { tmuxServer } from "../shared/tmux-server.ts";
import { limitsOf } from "./settings.ts";

export interface WakeResult { id: string; fail?: string; down?: string }
const mail = (name: string, root: string) => { try { return readdirSync(join(dirOf(root, name), "inbox")).filter(f => f.endsWith(".json")).length; } catch { return 0; } };
const starting = (id: string, now: number) => { const s = statSync(claimPath(id), { throwIfNoEntry: false }); return !!s && now - s.mtimeMs <= CLAIM_MS; };

/** Every try failed and its mail still lies there. */
export const cannotWake = (name: string, root = chatRoot()): boolean => Object.entries(wakesTried()).some(([noted, tries]) =>
	forward(noted, root) === name && tries >= limitsOf("unread-wake").tries! && !isLive(name, root) && mail(name, root) > 0);

async function look(noted: string, tries: number, now: number, root: string, deps: WakeDeps): Promise<WakeResult | undefined> {
	const id = `unread-wake:${noted}`, name = forward(noted, root), session = peerByName(name, root)?.session, n = mail(name, root);
	if (!n || isLive(name, root)) { forgetWake(noted); return { id }; }
	if (session && (starting(session, now) || await livePiPid(session, tmuxServer()))) return undefined; // on its way: the next run looks again
	const most = limitsOf("unread-wake").tries!;
	if (tries >= most) return { id, down: name, fail: `${name} could not be woken in ${most} tries; its mail is unread in ${join(dirOf(root, name), "inbox")}` };
	await startAsleep(name, root, now, { ...deps, again: true }).catch(() => false); // counted by startAsleep; the next run sees what came of it
	return undefined;
}

export async function checkUnreadWakes(now = Date.now(), root = chatRoot(), deps: WakeDeps = {}): Promise<WakeResult[]> {
	const out: WakeResult[] = [];
	for (const [name, tries] of Object.entries(wakesTried())) { const r = await look(name, tries, now, root, deps); if (r) out.push(r); }
	return out;
}
