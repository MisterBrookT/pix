// The chat's hub side: a sleeping session closed on the page or the phone has no process to say so, so its name is freed here.
import type { HubPlugin } from "../shared/hub-plugin.ts";
import { endSleep, nameOfSession } from "./chat.ts";

export const hub: HubPlugin = () => ({
	sessionClosed(session) { const name = nameOfSession(session); if (name) endSleep(name); },
});
