// What the health runner adds to /health (its cache, config, usage rows and counts). Used by runner-parts.ts and hub.ts.
import { logRead } from "../shared/phidb.ts";
import { listItems } from "../foryou/items.ts";
import { renderUsage, usageRows } from "./usage-counts.ts";
import { devRepos, readDev } from "./dev-store.ts";
import { issuesLine } from "./issue-tasks.ts";
import { alertsProblem } from "./alerts.ts";
import { ownersProblem } from "./owners.ts";
import type { HealthParts } from "./home.ts";

export const phiParts = (): HealthParts => ({ dev: readDev, repos: devRepos, procUsage: since => logRead("proc-usage", since), usage: () => renderUsage(usageRows()), owners: () => [alertsProblem(), ownersProblem()].filter(Boolean).join("; ") || undefined, issues: () => issuesLine() });

const line = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
/** The blockers /prompt-recap lists: open 4u items. */
export const localBlockers = (): string[] => [...new Set(listItems().map(i => line(i.text)).filter(Boolean))];
