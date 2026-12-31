// brook 2026-12-30: 4u's add and remember are a command now (scripts/4u.mjs), with the tool's rule kept: they work only in a run
// brook started himself (prompt-origin.ts). The session keeps `direct-runs/<session>/run.json` in 4u's folder for the length of such a
// run, and the command looks for it. `remember` never writes memory: it leaves an `<id>.ask.json` beside it, and the session asks brook
// with the next tool result (at the end of the run at the latest). Each request is taken once; one from another run is dropped unasked.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { quiet } from "../shared/stale.ts";
import { injection } from "../shared/injection.ts";
import { paths } from "./proactive.ts";

export interface DirectRun { id: string; pid: number; at: string; /** the session's name */ name: string }
export interface MemoryAsk { id: string; run: string; at: string; add: string[]; remove: string[] }

const ASK = ".ask.json";
const root = (dir?: string) => join(paths(dir).dir, "direct-runs");
const folder = (session: string, dir?: string) => /^[\w-][\w.-]*$/.test(session) ? join(root(dir), session) : undefined;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const readJson = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; } };
const list = (path: string) => { try { return readdirSync(path); } catch { return []; } };
const put = (file: string, value: object) => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 }); renameSync(tmp, file); };
const runOf = (path: string) => readJson<DirectRun>(join(path, "run.json"));

export const isSubagent = (env = process.env) => !!env.PI_SUBAGENT_CHILD || Number(env.PI_SUBAGENT_DEPTH) > 0;

function openRun(session: string, name: string, dir?: string): DirectRun | undefined {
	const at = folder(session, dir);
	if (!at) return undefined;
	const run = { id: randomUUID(), pid: process.pid, at: new Date().toISOString(), name };
	rmSync(at, { recursive: true, force: true }); mkdirSync(at, { recursive: true, mode: 0o700 });
	put(join(at, "run.json"), run);
	return run;
}
/** Ends this process's run of a session, or one a dead process left; its open requests go unasked. */
function closeRun(session: string, dir?: string): void {
	const at = folder(session, dir), pid = at && runOf(at)?.pid;
	if (at && (!pid || pid === process.pid || !alive(pid))) rmSync(at, { recursive: true, force: true });
}
const closeDead = (dir?: string) => { for (const s of list(root(dir))) closeRun(s, dir); };

/** This process's ancestors: Pi's bash, codemode and jobs all run below Pi. */
function ancestors(): Set<number> {
	const parent = new Map(execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8", maxBuffer: 16 << 20 }).split("\n").map(l => l.trim().split(/\s+/).map(Number) as [number, number]));
	const out = new Set<number>();
	for (let p = process.ppid; p > 1 && !out.has(p); p = parent.get(p) ?? 0) out.add(p);
	return out;
}
/** For the command: the direct run it was called in, else undefined. The Pi that opened the run must be above this process, so a
 *  dead Pi's record, a copied session id and an id inherited by another program open nothing. */
export function directRun(dir?: string, env = process.env): DirectRun | undefined {
	const at = env.PI_SESSION_ID && !isSubagent(env) ? folder(env.PI_SESSION_ID, dir) : undefined, run = at && runOf(at);
	return run && ancestors().has(run.pid) ? run : undefined;
}
/** For the command: leave a memory change for the session to ask brook about. */
export function requestMemory(run: DirectRun, session: string, add: string[], remove: string[], dir?: string): MemoryAsk {
	const ask = { id: randomUUID().slice(0, 8), run: run.id, at: new Date().toISOString(), add, remove };
	put(join(folder(session, dir)!, ask.id + ASK), ask); // the folder is gone when the run just ended: throws, nothing is left
	return ask;
}
/** Every waiting request of this run, oldest first. Removing the file is the claim. */
function takeAsks(session: string, run: DirectRun, dir?: string): MemoryAsk[] {
	const at = folder(session, dir)!, out: MemoryAsk[] = [];
	for (const f of list(at).filter(n => n.endsWith(ASK))) {
		const ask = readJson<MemoryAsk>(join(at, f));
		try { rmSync(join(at, f)); } catch { continue; }
		if (ask?.run === run.id && Array.isArray(ask.add) && Array.isArray(ask.remove)) out.push(ask);
	}
	return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Keeps the record of this session's direct run and asks brook its memory requests. Call after promptOrigin (it decides `direct` first). */
export function trackDirectRun(pi: ExtensionAPI, o: { direct: () => boolean; name: (ctx: ExtensionContext) => string; ask: (a: MemoryAsk, ctx: ExtensionContext, by: string) => Promise<string>; dir?: string }): void {
	let now: { session: string; run: DirectRun } | undefined, asking: Promise<unknown> = Promise.resolve();
	const tell = injection(pi, "phi-4u-memory");
	const idOf = (ctx?: ExtensionContext) => ctx?.sessionManager?.getSessionId?.() ?? "";
	const close = () => { const was = now; now = undefined; if (was) quiet(() => closeRun(was.session, o.dir)); };
	const take = () => (now && quiet(() => takeAsks(now!.session, now!.run, o.dir))) ?? [];
	// One question at a time, also when parallel tools end together.
	const askAll = (asks: MemoryAsk[], ctx: ExtensionContext, by: string) => {
		const all = asking.then(async () => { const out: string[] = []; for (const a of asks) out.push(`4u remember ${a.id}: ${await o.ask(a, ctx, by)}`); return out.join("\n\n"); });
		asking = all.catch(() => {});
		return all;
	};
	pi.on("session_start", (_e, ctx) => { close(); if (!isSubagent()) quiet(() => { closeRun(idOf(ctx), o.dir); closeDead(o.dir); }); });
	pi.on("before_agent_start", (_e, ctx) => {
		close();
		const session = o.direct() ? idOf(ctx) : "", run = session ? quiet(() => openRun(session, o.name(ctx), o.dir)) : undefined;
		if (run) now = { session, run };
	});
	pi.on("tool_result", async (event, ctx) => {
		// A call made by codemode: its script could drop the text, so the answer goes on codemode's own result.
		const by = now?.run.name ?? "", asks = event.parentToolCallId ? [] : take();
		if (!asks.length) return undefined;
		const text = await askAll(asks, ctx, by).catch((e: Error) => `4u remember failed: ${e.message}`);
		return { content: [...event.content, { type: "text" as const, text }], ...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }) };
	});
	pi.on("agent_end", (_e, ctx) => {
		const by = now?.run.name ?? "", asks = take();
		close();
		// Not awaited: the run is over, and the other plugins' agent_end must not wait for his answer.
		if (asks.length) void quiet(() => askAll(asks, ctx, by).then(text => tell({ kind: "4u memory", summary: "brook's answer on a memory change", text }, { deliverAs: "nextTurn" })));
	});
	pi.on("session_shutdown", close);
}
