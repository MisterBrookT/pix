import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { real } from "../shared/folder-names.ts";
import { launchPi, piCommand } from "../shared/launch.ts";
import { ask } from "../shared/ask.ts";
import { claimStart, dropClaim, endClaim, startOnce } from "../shared/start-claim.ts";
import { PHI_TMUX, tmuxServer } from "../shared/tmux-server.ts";
import { noteRestart } from "../job/disk.ts";
import { livePiPid } from "../chat/live-session-id.ts";
import { savedIdentity, type Identity } from "./saved.ts";

const run = promisify(execFile);
const WAIT = 30_000, POLL = 250, STOP = 30_000;
const effects = "History, saved todos and running jobs survive; a job that waits for a heavy slot does not start. In-process workers stop, detached runs may continue. The open worker list and check timer reset; tracked sessions re-arm checks.";
/** `pi`: this session's bus, to ask its host first. */
type Options = { pi?: Pick<ExtensionAPI, "events">; socket?: string; timeoutMs?: number; saved?: (id: string) => Promise<Identity> };

const alive = (pid: number) => {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try { process.kill(pid, 0); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") return false; throw e; }
};

type Peer = { name: string; session: string; pid: number; cwd: string; status: string; movedTo?: string; parent?: string; restartable?: boolean };
type Tmux = (...args: string[]) => Promise<string>;

function validate(first: Peer, name: string, caller?: string) {
	const id = first.session;
	if (first.name !== name || first.movedTo || first.parent || !id || !/^[\w-]+$/.test(id)) throw new Error(`No exact session for ${name}.`);
	if (!caller || caller === id || first.pid === process.pid) throw new Error("Cannot restart your own session; ask another session.");
}

function samePeer(first: Peer, current: Peer) {
	return current.session === first.session && current.pid === first.pid && !current.movedTo && current.cwd === first.cwd;
}

/** Busy is a reason to refuse, unless the session says that only jobs that go on by themselves keep it busy. */
function guard(first: Peer, current: Peer, old: number, workers: string[], force: boolean) {
	const risks: string[] = [];
	if (old && workers.length) risks.push(`workers: ${workers.join(", ")}`);
	if (old && current.status === "busy" && !current.restartable) risks.push("mid-turn or a job that would end");
	if (risks.length && !force) throw new Error(`${first.name}: ${risks.join("; ")}. Refused without force:true. ${effects}`);
	if (!samePeer(first, current)) throw new Error(`${first.name} changed during restart; retry.`);
	return risks;
}

async function replace(tmux: Tmux, pane: string, first: Peer, parent: string, sessionFile?: string): Promise<boolean> {
	const { name, session: id, cwd, pid: old } = first;
	// Let Pi finish shutdown before the replacement claims its chat name. Never kill a replacement with respawn -k.
	const prior = await tmux("show-options", "-p", "-v", "-t", pane, "remain-on-exit");
	await tmux("set-option", "-p", "-t", pane, "remain-on-exit", "on");
	try {
		const inspect = () => tmux("display-message", "-p", "-t", pane, "#{pane_pid} #{pane_dead}");
		if ((await inspect()) !== `${old} 0`) throw new Error(`Pane ${pane} changed; not stopping it.`);
		noteRestart(id, old);
		const stopped = Date.now();
		process.kill(old, "SIGTERM");
		const end = Date.now() + STOP;
		while (alive(old)) {
			if (Date.now() >= end) {
				const extra = Date.now() + STOP;
				while (alive(old) && Date.now() < extra) await delay(POLL);
				if (alive(old)) throw new Error(`${name} did not stop within ${STOP * 2} ms; it was left running.`);
			}
			await delay(POLL);
		}
		endClaim(id, "quit", undefined, stopped); // the claim of its own last start, when it left without dropping it
		if (!claimStart(id)) throw new Error(`${name} stopped, and someone else is starting it now.`);
		const command = piCommand({ session: sessionFile ?? id });
		try { await tmux("respawn-pane", "-t", pane, "-c", cwd, "-e", "PHI_AGENT=", "-e", `PI_SESSION_ID=${parent}`, `exec ${command}`); }
		catch { dropClaim(id); return false; } // the pane is gone: a new one is started
	} finally {
		try { await tmux("set-option", "-p", "-t", pane, ...(prior ? ["remain-on-exit", prior] : ["-u", "remain-on-exit"])); } catch {}
	}
	return true;
}

/** Up again: a new live process has joined the board as this session, in this folder. */
async function confirm(peer: () => Promise<Peer>, first: Peer, timeout: number) {
	const { name, session: id, pid: old, cwd } = first, end = Date.now() + timeout;
	let reason = "waiting for it to join the board";
	do {
		await delay(POLL);
		try {
			const p = await peer();
			if (p.name === name && p.session === id && real(p.cwd) === real(cwd) && p.pid !== old && p.status !== "gone" && p.status !== "asleep" && alive(p.pid)) return p.pid;
			reason = `board pid ${p.pid}, status ${p.status}, session ${p.session}`;
		} catch (e) { reason = String(e); }
	} while (Date.now() < end);
	throw new Error(`${name} restart not confirmed within ${timeout} ms: ${reason}. ${effects}`);
}

async function findPane(tmux: Tmux, old: number, socket: string, name: string) {
	const pane = old && (await tmux("list-panes", "-a", "-F", "#{pane_id} #{pane_pid}")).split("\n").find(s => s.endsWith(` ${old}`))?.split(" ")[0];
	if (old && !pane) throw new Error(`${name} pid ${old} is not a pane on ${socket}; not stopping it.`);
	return pane;
}

function exactName(raw?: string) {
	const name = raw?.trim();
	if (!name || !/^[a-z0-9._-]+$/.test(name) || /^\.+$/.test(name)) throw new Error("restart needs an exact top-level board name.");
	return name;
}

// eslint-disable-next-line complexity
export async function restart(raw: string | undefined, caller: string | undefined, force = false, options: Options = {}): Promise<string> {
	const name = exactName(raw);
	const { chatRoot, board } = await import("../chat/chat.ts");
	const peer = async () => JSON.parse(await readFile(join(chatRoot(), name, "me.json"), "utf8")) as Peer;
	const first = await peer(), { session: id, cwd } = first;
	validate(first, name, caller);
	await access(cwd);
	const saved = await (options.saved ?? savedIdentity)(id);
	const sessionFile = "file" in saved && typeof saved.file === "string" ? saved.file : undefined;
	const launchCwd = "cwd" in saved && typeof saved.cwd === "string" ? saved.cwd : cwd;
	await access(launchCwd);
	const socket = options.socket ?? PHI_TMUX;
	const tmux = async (...args: string[]) => (await run("tmux", ["-N", ...tmuxServer(socket), ...args], { timeout: STOP })).stdout.trim();
	const old = first.status !== "gone" && alive(first.pid) ? first.pid : 0;
	if (!sessionFile && old) throw new Error(`No saved session file for ${id}; restart it manually with session start --session-id ${id}.`);
	const duplicate = await livePiPid(id, tmuxServer(socket));
	if (duplicate && duplicate !== old) throw new Error(`session ${id} already has a live Pi (pid ${duplicate}); refusing a duplicate.`);
	if (board().some(p => p.session === id && p.pid !== old)) throw new Error(`Duplicate live session ${id}; not restarting.`);
	const pane = await findPane(tmux, old, socket, name);
	const tmuxName = pane ? await tmux("display-message", "-p", "-t", pane, "#{session_name}") : name;
	const { parent } = saved; // the stored lead first (saved.ts)
	const env = { PHI_AGENT: "", PI_SESSION_ID: parent ?? "" };
	const workers = board().filter(p => p.parent === id).map(p => p.name);
	const risks = guard(first, await peer(), old, workers, force);
	const asked = ask(options.pi, "session:restart", { id, cwd: launchCwd, name, parent: env.PI_SESSION_ID, force, caller: caller ?? "" });
	if (asked) await asked;
	const kept = asked || pane && await replace(tmux, pane, { ...first, cwd: launchCwd }, env.PI_SESSION_ID, sessionFile);
	const fresh = () => launchPi(launchCwd, { socket, session: sessionFile ?? id, name, tmuxName, env, ...(options.socket ? { run: async (args: string[]) => { await tmux(...args.slice(2)); } } : {}) });
	if (!kept && !await startOnce(id, fresh)) throw new Error(`${name} is already starting.`);
	const pid = await confirm(peer, first, options.timeoutMs ?? WAIT);
	return report(name, id, saved.role, parent, old, pid, risks);
}

function report(name: string, id: string, role: string | undefined, parent: string | undefined, old: number, pid: number, risks: string[]) {
	return `${old ? "Restarted" : "Resumed"} ${name} (${id}, ${role ?? "plain"}, parent ${parent ?? "none"}, pid ${old || "off"} -> ${pid}). ${risks.length ? `Forced: ${risks.join("; ")}. ` : ""}${effects}`;
}
