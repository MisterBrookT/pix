// The session plugin's config part, `knobs.session.folderExceptions`: folders whose session has another
// name than its folder, or another lead than the session in the nearest folder above. Each entry needs one of the two.
// Default none; the user's own exceptions live in their config.
import { list, obj, str, type ConfigPart } from "../shared/config-nodes.ts";

export const config: ConfigPart = {
	knobs: {
		session: obj({
			folderExceptions: list(obj({
				cwd: str(/^\S/, "path", "the folder (~ allowed)"),
				lead: str(/^[\w.-]{1,40}$/, "name", "the lead session's name"),
				name: str(/^[a-z0-9][a-z0-9._-]{0,23}$/, "session name", "the session's name"),
			}, "an exception"), "folders whose session has another name or lead than the folder rule gives"),
		}),
	},
	defaults: { knobs: { session: { folderExceptions: [] } } },
};
