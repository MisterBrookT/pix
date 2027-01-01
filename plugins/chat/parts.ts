// What chat does to sessions that do not run in this process: wake one, find its Pi in tmux, and who leads whom.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { tmuxServer } from "../shared/tmux-server.ts";
import { boardGroups } from "./sessions.ts";
import { startAsleep } from "./wake.ts";
import { livePiPid } from "./live-session-id.ts";
import type { ChatParts } from "./index.ts";

export const chatParts = (pi: Pick<ExtensionAPI, "events">): ChatParts => ({
	wake: (name, root, now, launch) => startAsleep(name, root, now, { pi, launch }),
	livePiPid: session => livePiPid(session, tmuxServer()),
	groups: async () => boardGroups(),
});
