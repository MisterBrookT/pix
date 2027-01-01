// The health runner and what it keeps (kv, log): alert routing, builds, outages, CPU/memory rows, slash-command counts. On with `knobs.healthRunner`.
import { releaseStatus } from "../shared/release-status.ts";
import { kvGet, kvSet, logAdd } from "../shared/phidb.ts";
import { watchSlashCommands } from "./usage-counts.ts";
import { recordPrOwner } from "./builds.ts";
import { phiParts, localBlockers } from "./phi-parts.ts";
import { healthRun } from "./runner.ts";
import { startUsage } from "./usage-store.ts";
import type { RunnerParts } from "./index.ts";

export const runnerParts: RunnerParts = {
	// brook 11-19: the warning shows once per clock hour across all sessions; the last warned hour is phi.db kv "health-warned-hour".
	warned: { last: () => String(kvGet("health-warned-hour", "") ?? ""), mark: hour => kvSet("health-warned-hour", hour) },
	log: entry => logAdd("health", { at: new Date().toISOString(), ...entry }),
	parts: phiParts,
	blockers: localBlockers,
	release: releaseStatus,
	startUsage,
	run: () => { void healthRun().catch(() => {}); void import("./builds.ts").then(b => b.buildsRun()).catch(() => {}); },
	watchSlashCommands: (pi, ctx) => watchSlashCommands(pi, ctx),
	recordPrOwner: recordPrOwner as RunnerParts["recordPrOwner"],
};
