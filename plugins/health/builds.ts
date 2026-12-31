// brook 12-21 (root-causes item 3, "a red build is loud"): a PR red, blocked or DIRTY for 15 min sends one
// chat line to one session, once per state change; phi tells its refused releases itself. The scan itself is
// build-scan.ts scanBuilds; this side gives it the repos, the stored state (phi.db kv build-scan) and the routing:
// the one receiver of Health's alerts (tell.ts; brook 2027-01-01), with a hint whose PR it is: the session that opened it, else the
// repo's owner in owners.json. Told with `run`, so the same state is said once; a PR that is no longer stuck ends it without a note.
import { kvGet, kvSet } from "../shared/phidb.ts";
import { repoNames } from "./dev-repos.ts";
import { readOwners, repoOwner } from "./owners.ts";
import { over, tell, type Tell } from "./tell.ts";
import { readKnobs } from "../shared/config.ts";

export type BuildAlert = { repo: string; number?: number; owner?: string; kind: string; text: string; run?: string };
export type ScanBuilds = (o: { repos: string[]; previous: unknown; notify: (a: BuildAlert) => Promise<void>; ended: (id: string, kind: string) => void; now: number }) => Promise<unknown>;
type Deliver = (r: Tell) => Promise<unknown>;
/** Session id -> board name (undefined when unknown). */
export type NameOf = (session: string) => Promise<string | undefined>;

/** The repos scanned: phi and pix, slugs from knobs.dev.repos. */
const BUILD_REPOS = ["phi", ...repoNames("pix")];
export const STATE = "build-scan";
const AT = "build-scan-at";
/** Scans at most this often across processes. */
const BUILD_EVERY_MS = 2 * 60_000;

const scanDefault: ScanBuilds = async o => (await import("./build-scan.ts")).scanBuilds(o);
const nameOfDefault: NameOf = async session => (await import("../chat/chat.ts")).nameOfSession(session);

/** Who opened the PR, from the bash call that opened it: `gh pr create` prints the URL. agent-config/bin/pr records only when used;
 * workers and leads also run plain `gh pr create` (phi#183, #184 on 12-21: "no owner recorded"), so health records it
 * here, on every session's tool_result. A subagent child records its parent (the lead): the worker ends with its turn,
 * and its board name would be gone when the build turns red. The first record stays (build-scan.ts reads it). */
export function recordPrOwner(e: { toolName?: string; input?: Record<string, unknown>; content?: { type: string; text?: string }[]; isError?: boolean }, session?: string, parent?: string): void {
	const who = parent || session;
	if (!who || e.toolName !== "bash" || e.isError || !/(?:^|[;&|]\s*)(?:\S+\/)?gh\s+pr\s+create\b|(?:^|[;&|]\s*)(?:\S+\/)?agent-config\/bin\/pr(?:\s|$)/.test(String(e.input?.command ?? ""))) return;
	const text = (e.content ?? []).map(c => c.text ?? "").join("\n");
	for (const m of text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\b/g)) {
		const key = `pr-owner:${m[1].toLowerCase()}#${m[2]}`;
		const had = kvGet<string | undefined>(key, undefined);
		if (!had || (parent && had === session)) kvSet(key, who); // agent-config/bin/pr wrote the worker's own id: the lead takes it
	}
}

async function slugs(): Promise<string[]> {
	const { devRepos } = await import("./dev-store.ts");
	return devRepos().filter(r => BUILD_REPOS.includes(r.name)).map(r => r.slug);
}

/** Whose it probably is: the session that opened the PR, else the repo's owner. owners.json has repo names, an alert has the slug. */
export async function likely(a: BuildAlert, nameOf: NameOf, owners = () => readOwners(), repos = () => readKnobs().dev.repos): Promise<string | undefined> {
	const own = a.owner ? await nameOf(a.owner).catch(() => undefined) : undefined;
	try { return own ?? repoOwner(owners(), repos().find(r => r.slug === a.repo)?.name ?? a.repo.split("/").pop()); } catch { return undefined; } // no list: no hint
}

export function makeNotify(deliver: Deliver, nameOf: NameOf): (a: BuildAlert) => Promise<void> {
	return async a => {
		const key = `build:${a.repo}${a.number ? `#${a.number}` : ""}:${a.kind}`;
		const text = `${a.text}${a.owner ? "" : " (no owner recorded)"}`.replace(/\s+/g, " ").trim();
		// A failed delivery throws, so scanBuilds keeps the state unsent and tries again next tick.
		const who = await likely(a, nameOf);
		await deliver({ key, text, ...(who ? { likely: who } : {}), ...(a.run ? { run: a.run } : {}) });
	};
}

/** One build scan, at most every BUILD_EVERY_MS. Returns whether it scanned. */
export async function buildsRun(o: { now?: number; scan?: ScanBuilds; deliver?: Deliver; nameOf?: NameOf; repos?: string[]; everyMs?: number } = {}): Promise<boolean> {
	const now = o.now ?? Date.now();
	if (now - (Number(kvGet(AT, 0)) || 0) < (o.everyMs ?? BUILD_EVERY_MS)) return false;
	kvSet(AT, now);
	const state = await (o.scan ?? scanDefault)({
		repos: o.repos ?? await slugs(), previous: kvGet(STATE, undefined), now,
		notify: makeNotify(o.deliver ?? tell, o.nameOf ?? nameOfDefault), ended: (id, kind) => over(`build:${id}:${kind}`),
	});
	kvSet(STATE, state ?? null);
	return true;
}
