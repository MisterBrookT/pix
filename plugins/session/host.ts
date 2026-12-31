// Phi-only: loaded by the Phi host (never by plain Pi), which hands it to the session plugin on `phi:host:session`.
// Everything here may import the Phi base (core/*) and the agents desk: tmux, restart.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ask } from "../shared/ask.ts";
import { launchPi } from "../shared/launch.ts";
import { startOnce } from "../shared/start-claim.ts";
import { tmuxServer } from "../shared/tmux-server.ts";
import { startAsleep } from "../chat/wake.ts";
import { chatRoot } from "../chat/chat.ts";
import { livePiPid } from "../chat/live-session-id.ts";
import { deskNow } from "../agents/desk.ts";
import { restart } from "./restart.ts";
import type { NewSession, SessionHost } from "./index.ts";

type Bus = Pick<ExtensionAPI, "events">;

/** A new session: this session's host starts it (its limit per folder then holds), else pix does, in tmux. */
export async function startNew(pi: Bus, o: NewSession, launch: typeof launchPi = launchPi): Promise<void> {
	const { id, path: cwd, name, tmuxName, prompt, parent, role } = o;
	const asked = ask(pi, "session:start", { id, cwd, name, tmuxName, prompt, parent, role });
	if (asked) { await asked; return; }
	const env = { PHI_AGENT: role === "plain" ? "" : role, PI_SESSION_ID: parent };
	if (!await startOnce(id, () => launch(cwd, { sessionId: id, name, tmuxName, prompt, env }))) throw new Error(`${name} is already starting.`);
}

/** Ask a session to stop. Pi saves and leaves on SIGTERM, as on a restart; a sleeping one has no process. */
export async function endSession(pi: Bus, o: { id: string; name: string; pid?: number }): Promise<void> {
	const asked = ask(pi, "session:end", { id: o.id, name: o.name });
	if (asked) { await asked; return; }
	if (!o.pid) return;
	// The board's process must be the one tmux runs for this session: a process id can be used again.
	if (await livePiPid(o.id, tmuxServer()) !== o.pid) throw new Error(`${o.name} (pid ${o.pid}) does not run in pix's tmux; close it yourself.`);
	process.kill(o.pid, "SIGTERM");
}

export const host = (pi: Pick<ExtensionAPI, "events">): SessionHost => ({
	start: o => startNew(pi, o),
	get tmux() { return tmuxServer(); },
	end: o => endSession(pi, o),
	restart: (name, caller, force) => restart(name, caller, force, { pi }),
	desk: deskNow,
	wake: name => startAsleep(name, chatRoot(), Date.now(), { pi }),
});
throw new Error("broken on purpose: the proof for @both");
