// The health plugin's config part (shared/config.ts): `knobs.health`, the evening; brook 12-19: `knobs.dev.repos`, the repos
// /health dev shows (name and GitHub slug).
import { bool, list, obj, oneOf, str, type ConfigPart } from "../shared/config-nodes.ts";

import { DEV_REPOS } from "./dev-repos.ts";
import { DAYS, HEALTH_DEFAULTS } from "./rules.ts";
export { DEV_REPOS, type DevRepo } from "./dev-repos.ts";

const hhmm = (what: string) => str(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM", what);
export const config: ConfigPart = {
	knobs: {
		health: obj({
			evening: obj({ from: hhmm("the evening starts (an hourly wrap-up note from here)"), until: hhmm("the evening ends (may be after midnight)") }, "evening hours with an hourly wrap-up note"),
			days: list(oneOf(DAYS, "a weekday"), "which evenings count (a night belongs to the evening it starts)", { unique: true }),
		}),
		healthRunner: bool("true = sessions here run the health checks: alerts to the session that owns each, CPU and memory rows, slash-command counts"),
		dev: obj({
			repos: list(obj({
				name: str(/^[\w.-]{1,40}$/, "name", "the short name shown (and /health <name>)"),
				slug: str(/^[\w.-]+\/[\w.-]+$/, "owner/repo", "the GitHub repo"),
			}, "a repo", true), "the repos /health dev shows, in order"),
			issueRepo: str(/^[\w.-]+\/[\w.-]+$/, "owner/repo", "the repo the nightly's failure issues go to; unset = no issues (use a private repo: they carry test logs)"),
		}),
	},
	defaults: { knobs: { health: HEALTH_DEFAULTS, healthRunner: false, dev: { repos: DEV_REPOS } } },
};
