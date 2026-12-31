// Start a session that is asleep or not running, so that it reads its inbox. Inside a session its host is asked first
// (docs/interface.md, pix:session:wake); outside one, or with no answer, the host's command (`knobs.chat.wakeCommand`); and without
// one, or when its server does not run, pix starts it in tmux itself. Either way one process
// starts it: whoever does takes the start claim (shared/start-claim.ts).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile, type ExecFileException } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ask } from "../shared/ask.ts";
import { readKnobs } from "../shared/config.ts";
import { locked } from "../shared/index-db.ts";
import { launchPi } from "../shared/launch.ts";
import { kvGet, kvSet, writable } from "../shared/phidb.ts";
import { quietly } from "../shared/stale.ts";
import { startOnce } from "../shared/start-claim.ts";
import { tmuxServer } from "../shared/tmux-server.ts";
import { NoSavedSession, savedIdentity } from "../session/saved.ts";
import { dirOf, endSleep, isAsleep } from "./chat.ts";
import { livePiPid, requireNoLivePi } from "./live-session-id.ts";

type Peer = { name: string; cwd: string; session?: string };
export type WakeLaunch = (cwd: string, session?: string) => Promise<void>;
/** `pi`: this session's bus, to ask its host. `launch`: a test's stand-in for tmux. `endMs`: how long the old process may take to end.
 *  `commandMs`: how long the host's command may take. `again`: a further try for the same mail, so the cooldown does not count. */
export interface WakeDeps { pi?: Pick<ExtensionAPI, "events">; launch?: WakeLaunch; endMs?: number; commandMs?: number; again?: boolean }

/** A session that is not asleep is started at most once per this long, so a burst of alerts opens one session, not many. */
export const START_COOLDOWN_MS = 10 * 60_000;
const STARTED = "alert-started", TRIED = "wake-tried", END_MS = 10_000, POLL_MS = 250, COMMAND_MS = 30_000, NO_SERVER = 3;
const peerOf = (name: string, root: string): Peer | undefined => { try { return JSON.parse(readFileSync(join(dirOf(root, name), "me.json"), "utf8")); } catch { return undefined; } };

/** Sessions that were to be woken, and how often it was tried. Health (unread-wakes.ts) tries again and forgets them once their mail is read. */
export const wakesTried = (): Record<string, number> => kvGet<Record<string, number>>(TRIED, {});
function noteWake(name: string): void { locked(writable(), () => { const all = wakesTried(); kvSet(TRIED, { ...all, [name]: (all[name] ?? 0) + 1 }); }); }
export function forgetWake(name: string): void { locked(writable(), () => { const { [name]: _, ...rest } = wakesTried(); kvSet(TRIED, rest); }); }

/** The saved session in its own folder, with its lead and its name in tmux. */
async function startSaved(id: string, name: string): Promise<void> {
	const { file, cwd, parent } = await savedIdentity(id);
	await launchPi(cwd, { session: file, tmuxName: name.replace(/[.:]/g, "_"), env: { PHI_AGENT: "", PI_SESSION_ID: parent ?? "" } });
}

/** Asks the host's command. "nobody": there is none, or its server does not run, so pix may start the session. "no": refused, or it is not
 *  clear what happened: a second way could start it twice. */
async function askCommand(id: string, ms: number): Promise<"taken" | "nobody" | "no"> {
	const file = readKnobs().chat.wakeCommand.replace(/^~(?=\/)/, homedir());
	if (!file || !existsSync(file)) return "nobody";
	await savedIdentity(id); // a deleted chat is no question for the host
	return new Promise(done => execFile(process.execPath, [file, "wake", id], { timeout: ms, killSignal: "SIGKILL" }, quietly((e: ExecFileException | null) => done(!e ? "taken" : e.code === NO_SERVER ? "nobody" : "no"))));
}
/** The host's command, else pix itself under the start claim (the host takes the claim on its own). */
async function startOutside(p: { id: string; name: string; cwd: string }, o: WakeDeps, now?: number): Promise<"asked" | "refused" | "started" | "other"> {
	const said = await askCommand(p.id, o.commandMs ?? COMMAND_MS);
	if (said !== "nobody") return said === "taken" ? "asked" : "refused";
	return await startOnce(p.id, () => o.launch ? o.launch(p.cwd, p.id) : startSaved(p.id, p.name), { now }) ? "started" : "other";
}

/** A session says it sleeps just before its process ends: a start meanwhile would be a second process on one chat file. */
async function processEnded(id: string, ms: number): Promise<boolean> {
	for (const end = Date.now() + ms; await livePiPid(id, tmuxServer());) {
		if (Date.now() >= end) return false;
		await delay(POLL_MS);
	}
	return true;
}

/** True: it is starting. False: it could not be started now, and its message stays in the inbox. */
async function wakeSleeping(p: Peer & { session: string }, root: string, o: WakeDeps): Promise<boolean> {
	const { session: id, name, cwd } = p;
	if (!await processEnded(id, o.endMs ?? END_MS)) return false;
	if (!isAsleep(name, root)) return true; // it came up meanwhile
	const asked = ask(o.pi, "session:wake", { id, cwd, name });
	if (asked) { await asked; return true; }
	try {
		// "other" = someone else is starting it at this moment, and it reads the same inbox.
		return await startOutside({ id, name, cwd }, o) !== "refused";
	} catch (e) {
		if (e instanceof NoSavedSession) { endSleep(name, root); forgetWake(name); } // its chat was deleted: the name is free again
		return false;
	}
}

/** Start `name` in its folder on its own session file; one that is not asleep once per cooldown. Rejects with the host's own words. */
export async function startAsleep(name: string, root: string, now: number, o: WakeDeps = {}): Promise<boolean> {
	const p = peerOf(name, root), recent = () => now - (kvGet<Record<string, number>>(STARTED, {})[name] ?? 0) < START_COOLDOWN_MS;
	if (p?.session && isAsleep(name, root)) { noteWake(name); return wakeSleeping({ ...p, name, session: p.session }, root, o); }
	if (!p?.cwd || (!o.again && recent())) return false;
	noteWake(name);
	try { await requireNoLivePi(p.session, tmuxServer()); } catch (e) { throw new Error(`${e instanceof Error ? e.message : String(e)} Refusing to wake duplicate.`); }
	// Two processes can bring two alerts for one session at the same moment: the first to write the time starts it.
	const mine = locked(writable(), () => { if (!o.again && recent()) return false; kvSet(STARTED, { ...kvGet<Record<string, number>>(STARTED, {}), [name]: now }); return true; });
	if (!mine) return false;
	const { cwd, session } = p;
	if (!session) { await (o.launch ?? (dir => launchPi(dir, {})))(cwd); return true; }
	// By its file: with an id, Pi asks "Fork this session?" when the chat file lies under another folder, and nobody answers.
	return ["asked", "started"].includes(await startOutside({ id: session, name, cwd }, o, now));
}
