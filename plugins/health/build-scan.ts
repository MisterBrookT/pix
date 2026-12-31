// The build scan (from phi's scripts/build-alert.mjs, 2026-12-25; only this plugin used it): open PRs that stay red,
// blocked or in conflict for 15 min, each told once per state. builds.ts owns timing and delivery.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { kvGet } from "../shared/phidb.ts";
import { limitsOf } from "./settings.ts";
import type { BuildAlert } from "./builds.ts";

const exec = promisify(execFile);
interface Check { name?: string; context?: string; conclusion?: string; state?: string; detailsUrl?: string; description?: string }
interface Pr { number: number; headRefOid: string; isDraft?: boolean; mergeable?: string; mergeStateStatus?: string; statusCheckRollup?: Check[] }
interface Row { state: string; since: number; sent?: boolean }
/** The stored scan: a row per PR ("owner/repo#1"). */
type Rows = Record<string, Row>;
type Gh = (args: string[]) => Promise<unknown>;
interface Ctx { previous: Rows; next: Rows; notify: (a: BuildAlert) => Promise<void>; ended?: (id: string, kind: string) => void; now: number; gh: Gh; owner: (repo: string, n: number) => string | undefined }

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0];
async function github(args: string[]): Promise<unknown> {
	const { stdout } = await exec("gh", args, { timeout: 30_000, maxBuffer: 8 << 20 });
	return args[0] === "run" ? stdout : JSON.parse(stdout);
}

function problem(pr: Pr): { kind: string; check?: Check } | undefined {
	if (pr.isDraft) return undefined;
	const failed = (pr.statusCheckRollup ?? []).filter(c => ["FAILURE", "TIMED_OUT", "CANCELLED", "ERROR"].includes(c.conclusion ?? c.state ?? ""));
	if (failed.length) return { kind: "red", check: failed.find(c => c.detailsUrl && !/locked/.test(c.name ?? "")) ?? failed[0] };
	if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY") return { kind: "DIRTY" };
	return pr.mergeStateStatus === "BLOCKED" ? { kind: "BLOCKED" } : undefined;
}

/** The first error line of a failed check's log. */
async function detail(repo: string, check: Check, gh: Gh): Promise<string> {
	const job = /\/job\/(\d+)/.exec(check.detailsUrl ?? "")?.[1];
	if (!job) return check.description || "check failed";
	try {
		const log = String(await gh(["run", "view", "-R", repo, "--job", job, "--log-failed"]));
		const line = log.split("\n").find(l => /##\[error\]|\b(?:Error|FAIL|fatal):? |✖/.test(l));
		// eslint-disable-next-line no-control-regex -- terminal colours in the log
		if (line) return line.replace(/^.*?\t.*?\t\S+\s+/, "").replace(/\x1b\[[0-9;]*m/g, "").slice(0, 240);
	} catch (e) { console.warn(`build log ${job}: ${firstLine(e)}`); }
	return `log unavailable: ${check.detailsUrl}`;
}

async function scanPr(ctx: Ctx, repo: string, pr: Pr): Promise<void> {
	const id = `${repo}#${pr.number}`, p = problem(pr);
	if (!p) return;
	const label = p.check?.name ?? p.check?.context ?? p.kind, state = `${pr.headRefOid}:${p.kind}:${label}`, last = ctx.previous[id];
	const row = ctx.next[id] = last?.state === state ? { ...last } : { state, since: ctx.now };
	if (row.sent || ctx.now - row.since < limitsOf("build").minutes! * 60_000) return;
	const why = p.check ? await detail(repo, p.check, ctx.gh) : p.kind === "DIRTY" ? "merge conflict; rebase required" : "merge blocked by branch rules";
	await ctx.notify({ repo, number: pr.number, owner: ctx.owner(repo, pr.number), kind: p.kind, text: `${id} ${label}: ${why}`, run: `${state}:${row.since}` });
	row.sent = true;
}

async function scanRepo(ctx: Ctx, repo: string): Promise<void> {
	let prs: Pr[];
	try { prs = await ctx.gh(["pr", "list", "-R", repo, "--state", "open", "--limit", "100", "--json", "number,headRefOid,isDraft,mergeable,mergeStateStatus,statusCheckRollup"]) as Pr[]; }
	catch (e) {
		console.warn(`build scan ${repo}: ${firstLine(e)}`);
		for (const [id, row] of Object.entries(ctx.previous)) if (id.startsWith(`${repo}#`)) ctx.next[id] = row;
		return;
	}
	for (const pr of prs) await scanPr(ctx, repo, pr);
}

export async function scanBuilds(o: { repos: string[]; previous: unknown; notify: Ctx["notify"]; ended?: Ctx["ended"]; now?: number; gh?: Gh; owner?: Ctx["owner"] }): Promise<unknown> {
	const owner = o.owner ?? ((repo: string, n: number) => kvGet<string | undefined>(`pr-owner:${repo.toLowerCase()}#${n}`, undefined));
	const ctx: Ctx = { previous: (o.previous ?? {}) as Rows, next: {}, notify: o.notify, ended: o.ended, now: o.now ?? Date.now(), gh: o.gh ?? github, owner };
	for (const repo of o.repos) await scanRepo(ctx, repo);
	const kindOf = (row: Row | undefined) => row?.state.split(":")[1];
	for (const [id, row] of Object.entries(ctx.previous)) if (row?.sent && kindOf(ctx.next[id]) !== kindOf(row)) ctx.ended?.(id, kindOf(row)!); // green, merged, closed, or stuck in another way
	return ctx.next;
}
