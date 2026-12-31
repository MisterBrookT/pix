// The chat plugin's config part, `knobs.chat.wakeCommand`: who starts a sleeping session when pix is asked from outside a session.
import { obj, str, type ConfigPart } from "../shared/config-nodes.ts";

export interface ChatKnobs { wakeCommand: string }

export const config: ConfigPart = {
	knobs: {
		chat: obj({
			wakeCommand: str(/^$|^[~/]\S*$/, "path", "a script of the app that hosts the sessions (~ allowed), run as `node <path> wake <session id>`; empty = pix starts them itself"),
		}),
	},
	defaults: { knobs: { chat: { wakeCommand: "" } satisfies ChatKnobs } },
};
