// Phi-only: loaded by the Phi host (never by plain Pi), which hands it to the chat plugin on `phi:host:chat`.
// Everything here may import the Phi base (core/*): the tmux server, phi.db.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { tmuxServer } from "../shared/tmux-server.ts";
import { boardGroups } from "./sessions.ts";
import { startAsleep } from "./wake.ts";
import { livePiPid } from "./live-session-id.ts";
import type { ChatHost } from "./index.ts";

export const host = (pi: Pick<ExtensionAPI, "events">): ChatHost => ({
	wake: (name, root, now, launch) => startAsleep(name, root, now, { pi, launch }),
	livePiPid: session => livePiPid(session, tmuxServer()),
	groups: async () => boardGroups(),
});
