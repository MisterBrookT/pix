// brook 12-21 (root-causes item 3, "a red build is loud"): a PR red, blocked or DIRTY for 15 min, or a release the check
// refused, sends one chat line to one session, once per state change. The scan itself is
// build-scan.ts scanBuilds; this side gives it the repos, the stored state (phi.db kv
// build-scan), the latest refusal (kv release-refusal, written by the base's release check) and the routing:
// the session the PR recorded; none known (a bot's PR) -> the repo's owner in owners.json, which gives its lead for a repo
// that is not listed (owners.ts). No copy to anyone else (brook 2026-12-30: health alerts are too frequent). Delivery is
// deliverAlert with `run`, so the same state is said once.
import { kvGet, kvSet } from "../shared/phidb.ts";
import { repoNames } from "./dev-repos.ts";
import { readOwners, repoOwner } from "./owners.ts";
import { readKnobs } from "../shared/config.ts";
const HEALTH = "health"; // runner.ts HEALTH; not imported so this loads without the accounts plugin

export type BuildAlert = { repo: string; number?: number; owner?: string; kind: string; text: string; run?: string };
/** `late`: the check ran out of time and is tried again; nothing failed. */
export type Refusal = { sha: string; why: string; at: string | number; late?: boolean } | null;
export type ScanBuilds = (o: { repos: string[]; previous: unknown; notify: (a: BuildAlert) => Promise<void>; now: number; refusal: Refusal }) => Promise<unknown>;
type Deliver = (r: { to: string; from: string; key: string; text: string; run?: string }) => Promise<unknown>;
/** Session id -> board name (undefined when unknown). */
export type NameOf = (session: string) => Promise<string | undefined>;

/** The repos scanned: phi and pix, slugs from knobs.dev.repos. */
const BUILD_REPOS = ["phi", ...repoNames("pix")];
export const STATE = "build-scan", REFUSAL = "release-refusal";
const AT = "build-scan-at", SEEN = "build-refusal-seen";
/** Scans at most this often across processes; a new refusal skips the wait. */
const BUILD_EVERY_MS = 2 * 60_000;

const scanDefault: ScanBuilds = async o => (await import("./build-scan.ts")).scanBuilds(o);
const deliverDefault: Deliver = async r => (await import("../chat/alert.ts")).deliverAlert(r);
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

/** The one session that hears an alert: the PR's own, else the repo's owner. owners.json has repo names, an alert has the slug. */
export async function recipient(a: BuildAlert, nameOf: NameOf, owners = () => readOwners(), repos = () => readKnobs().dev.repos): Promise<string> {
	const own = a.owner ? await nameOf(a.owner).catch(() => undefined) : undefined;
	return own ?? repoOwner(owners(), repos().find(r => r.slug === a.repo)?.name ?? a.repo.split("/").pop());
}

export function makeNotify(deliver: Deliver, nameOf: NameOf): (a: BuildAlert) => Promise<void> {
	return async a => {
		const key = `build:${a.repo}${a.number ? `#${a.number}` : ""}:${a.kind}`;
		const text = `${a.text}${a.owner || a.kind === "late" ? "" : " (no owner recorded)"}`.replace(/\s+/g, " ").trim();
		// A failed delivery throws, so scanBuilds keeps the state unsent and tries again next tick.
		await deliver({ to: await recipient(a, nameOf), from: HEALTH, key, text, ...(a.run ? { run: a.run } : {}) });
	};
}

/** One build scan, at most every BUILD_EVERY_MS, at once when kv release-refusal changed. Returns whether it scanned. */
export async function buildsRun(o: { now?: number; scan?: ScanBuilds; deliver?: Deliver; nameOf?: NameOf; repos?: string[]; everyMs?: number } = {}): Promise<boolean> {
	const now = o.now ?? Date.now(), refusal = kvGet<Refusal>(REFUSAL, null) ?? null;
	const mark = refusal ? `${refusal.sha}@${refusal.at}` : "", fresh = mark !== kvGet(SEEN, "");
	if (!fresh && now - (Number(kvGet(AT, 0)) || 0) < (o.everyMs ?? BUILD_EVERY_MS)) return false;
	kvSet(AT, now);
	const state = await (o.scan ?? scanDefault)({
		repos: o.repos ?? await slugs(), previous: kvGet(STATE, undefined), now, refusal,
		notify: makeNotify(o.deliver ?? deliverDefault, o.nameOf ?? nameOfDefault),
	});
	kvSet(STATE, state ?? null);
	kvSet(SEEN, mark);
	return true;
}
