// brook 12-17: the `session` tool starts a long-lived Pi session: its name, its role, the brief as the first prompt. Phi's
// hub starts it (host.ts, POST /api/launch), as it does for the page and the phone, so its limit per folder holds for all. Parent: the starter; a desk has none; a
// meta goes under the desk. Each started session is open on the check clock until it sends this session a chat
// message starting with "done:" or leaves the board.
// brook 12-19: `assign` hands a task to a session already on the board (sent with chat's send) and tracks it the same
// way; `drop` stops tracking. While any is open the status row says "Waiting on <names>" (SESSION_STATUS) and the clock
// paints its check time, so the Mac and phone strip show them with no job or subagent running. Chat stays pure messaging.
import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { CHECK_CHANGED, sharedClock } from "../shared/check-clock.ts";
import { clock } from "../shared/tracker.ts";
import { readKnobs } from "../shared/config.ts";
import { exceptionOf, full, inside, leadByFolder, real, type FolderException } from "../shared/folder-names.ts";
import { guard, hostBridge, needsHost } from "../shared/host-services.ts";
import { hubRequest } from "../shared/hub-request.ts";
import { endClaim } from "../shared/start-claim.ts";
import { interval, stopInterval } from "../shared/timers.ts";
import { livePiPid } from "../chat/live-session-id.ts";
import repoHold, { keyForCwd, liveHolderFor } from "./repo-hold.ts";

/** What phi's hub needs to start a session (POST /api/launch). `parent`: a session id, "" = none. */
export interface NewSession { path: string; id: string; name: string; tmuxName: string; prompt: string; parent: string; role: Role }
/**
 * What the Phi app lends `session` (plugins/session/host.ts). Starting, ending and restarting a session are the Phi
 * app's: its tmux server (kept up by its hub), its hub's session list and its desk. Listing, assigning, dropping and the
 * check clock are plain Pi and need none of it.
 */
export interface SessionHost {
	/** Rejects with the hub's own sentence when it refuses. */
	start(o: NewSession): Promise<void>;
	/** The tmux arguments that pick Phi's own server (tmuxServer()). */
	readonly tmux: string[];
	/** The hub's token file, for ending a session. */
	hub: { tokenPath: string };
	restart(name: string | undefined, caller: string | undefined, force?: boolean): Promise<string>;
	/** The desk session id, if any (the agents plugin's desk). */
	desk(): string | undefined;
	/** Start a sleeping session, so that it reads its inbox. */
	wake(name: string): Promise<boolean>;
}
const need = (what: string) => needsHost(`session ${what}`, "Phi's tmux server, hub and desk").replace(/\.$/, "");

type Role = "plain" | "meta" | "desk";
/** One record for started and assigned work (session entries, so it survives /reload). task: the brief's or task's first line. */
export interface Tracked { kind: "started" | "assigned"; name: string; task: string; at: number; role?: Role; cwd?: string; id?: string; done?: boolean; gone?: boolean; seen?: boolean }
type Send = (from: string, to: string, text: string) => unknown;
type StatusUi = { setStatus(key: string, text?: string): void };
type BoardRow = { name: string; session?: string; cwd?: string; pid?: number; busy?: boolean };
export interface SessionDeps {
	/** Live board rows (the chat plugin's board). */
	board?: () => BoardRow[];
	/** The desk session id, if any (the agents plugin's desk). */
	desk?: () => string | undefined;
	/** Chat's send (the chat plugin's chat.ts send): the same inbox delivery as `chat send`. */
	send?: Send;
	/** The sleeping session of a name (chat.ts asleepPeer): not on the board, but not over. */
	asleep?: (name: string) => BoardRow | undefined;
	now?: () => number;
}

const sessionEntries = (ctx: { sessionManager: { getEntries(): unknown[] } }) => ctx.sessionManager.getEntries();
const STARTED = "phi-session-started", DONE = "phi-session-done";
/** The status key for the wait words ("Waiting on tools and research"); footer/status-text.ts puts it on the row. */
export const SESSION_STATUS = "phi-sessions";
const TICK = "session-board", TICK_MS = 60_000;
/** A session not on the board this long after its start counts as stopped. */
const JOIN_GRACE_MS = 3 * 60_000;
const M = 60_000;

/**
 * The folder rule (brook 12-17): a session starts others inside its own folder only (the same folder counts). A desk may
 * start anywhere. Exceptions, by folder and lead name, come from config `knobs.session.folderExceptions`.
 */
/** Why `cwd` may not sit under `lead`, or undefined when it may. */
export function folderProblem(cwd: string, lead: { name: string; cwd?: string } | undefined, name: string, home = homedir(), exceptions: readonly FolderException[] = []): string | undefined {
	if (!lead?.cwd) return undefined;
	const dir = full(cwd, home), top = full(lead.cwd, home);
	if (inside(dir, top) || inside(real(dir), real(top))) return undefined;
	if (exceptionOf(cwd, exceptions, home).lead === lead.name) return undefined;
	return `${cwd} is outside ${lead.name}'s folder ${lead.cwd}: a session sits inside its lead's folder. Use ${top}/${name} (or another folder inside ${top}).`;
}

/** The parent of a new session: none for a desk, the desk for a meta, else the lead by folder. */
const parentOf = (role: Role, lead: string | undefined, desk: string | undefined) => (role === "desk" ? "" : role === "meta" ? desk : lead) ?? "";

/** The status row's wait words (brook 12-19). shared/strip-line.ts splits the row on commas, so names never take one. */
export function waitText(names: string[]): string | undefined {
	if (!names.length) return undefined;
	return `Waiting on ${names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} + ${names.length - 1}`}`;
}
const summary = (t: string) => { const line = t.trim().split("\n")[0].trim(); return line.length > 60 ? `${line.slice(0, 59)}…` : line; };

export default function sessionExtension(pi: ExtensionAPI, deps: SessionDeps = {}) {
	const bridge = hostBridge<SessionHost>("session");
	bridge.bind(pi);
	const host = () => bridge.get();
	repoHold(pi, () => host().tmux);
	const now = deps.now ?? Date.now;
	let chat: typeof import("../chat/chat.ts") | undefined;
	const board = () => deps.board?.() ?? chat?.board() ?? [];
	const asleep = (name: string): BoardRow | undefined => deps.asleep ? deps.asleep(name) : chat?.asleepPeer(name);
	const desk = () => deps.desk ? deps.desk() : host().desk?.();
	const tracked = new Map<string, Tracked>();
	let me: string | undefined, myCwd: string | undefined, ui: StatusUi | undefined;
	const checks = sharedClock(pi);

	/** Closes what left the board: an assigned session at once, a started one after it joined (or JOIN_GRACE_MS).
	 *  board() reads a file per session ever named (1356 on 2026-12-25), so: only with something open, and never from open() below. */
	const refresh = () => {
		if (!open().length) return;
		const live = new Set(board().map(p => p.name));
		for (const s of tracked.values()) {
			if (s.done || s.gone) continue;
			if (live.has(s.name) || asleep(s.name)) s.seen = true;
			else if (s.kind === "assigned" || s.seen || now() - s.at > JOIN_GRACE_MS) s.gone = true;
		}
	};
	const open = () => [...tracked.values()].filter(s => !s.done && !s.gone);
	/** One step after any change: close what left, repaint the wait words, move the clock (it paints the check time). */
	const sync = () => {
		refresh();
		const names = open().map(s => s.name);
		guard(() => ui?.setStatus(SESSION_STATUS, waitText(names)), pi);
		// While something is open, the board is looked at now and then, so a session that quit leaves the row.
		if (names.length) interval(TICK, sync, TICK_MS, pi); else stopInterval(TICK);
		checks.arm();
	};
	checks.source("sessions", {
		open: () => open().length, // asked at every repaint and once a second: no file reads; TICK and each change refresh
		cover: (t) => { refresh(); return open().map(s => s.kind === "assigned"
			? `Session ${s.name} (assigned ${clock(s.at)}: ${s.task}): no done: yet, ${Math.round((t - s.at) / M)} min.`
			: `Session ${s.name} (${s.role}, ${s.cwd}): started ${clock(s.at)}, no done: yet, ${Math.round((t - s.at) / M)} min.`); },
	});
	pi.events?.on?.(CHECK_CHANGED, () => guard(() => ui?.setStatus(SESSION_STATUS, waitText(open().map(s => s.name))), pi));
	const close = (name: string, how: "done" | "dropped") => {
		const s = tracked.get(name);
		if (!s) return;
		if (how === "done") s.done = true; else s.gone = true;
		pi.appendEntry(DONE, { name, ...(how === "dropped" ? { dropped: true } : {}) });
		sync();
	};
	const track = (s: Tracked) => { tracked.set(s.name, s); pi.appendEntry(STARTED, s); sync(); if (open().length) checks.progress(); };

	pi.on("session_start", async (_e, ctx) => {
		bridge.bind(pi);
		me = ctx.sessionManager.getSessionId(); myCwd = ctx.cwd;
		if (ctx.hasUI) { ui = ctx.ui; checks.show(ctx.ui); }
		tracked.clear();
		for (const e of sessionEntries(ctx) as { type: string; customType?: string; data?: Partial<Tracked> & { dropped?: boolean } }[]) {
			const name = e.type === "custom" ? e.data?.name : undefined;
			if (!name) continue;
			if (e.customType === STARTED) tracked.set(name, { ...(e.data as Tracked), kind: (e.data as Tracked).kind ?? "started" });
			const s = tracked.get(name);
			if (e.customType === DONE && s) { if (e.data?.dropped) s.gone = true; else s.done = true; }
		}
		// chat is this package's own board; loaded lazily so a session without it still lists and tracks.
		if (!deps.board || !deps.send) chat = await import("../chat/chat.ts").catch(() => undefined);
		sync();
	});
	pi.on("session_shutdown", (e: { reason?: string }) => {
		stopInterval(TICK);
		// A release change goes on in the same process (chat/index.ts), as a reload does.
		if (me && /^[\w-]+$/.test(me)) endClaim(me, process.env.PHI_RESTARTING === "1" ? "reload" : e?.reason ?? "quit");
	});
	// A chat message from a tracked session that starts with "done:" closes it on the clock.
	pi.on("message_end", (e) => {
		const m = e.message as { role?: string; customType?: string; details?: { from?: string; text?: string } };
		if (m?.role !== "custom" || m.customType !== "phi-chat") return;
		const s = m.details?.from ? tracked.get(m.details.from) : undefined;
		if (!s || s.done || s.gone) return;
		const text = m.details?.text ?? "";
		if (/^\s*done:/i.test(text)) close(s.name, "done");
		else if (/^\s*progress:\s*\S/i.test(text)) checks.progress();
	});

	/** Whose folder a new session must be in: nobody's for a desk, the desk's for a meta, else this session's. */
	const leadOf = (role: Role, deskId: string | undefined) => {
		if (role === "desk") return undefined;
		const rows = board(), by = (id: string | undefined) => rows.find(p => p.session && p.session === id);
		return role === "meta" ? by(deskId) : { name: by(me)?.name ?? "this session", cwd: myCwd };
	};
	const text = (t: string, details: object = {}) => ({ content: [{ type: "text" as const, text: t }], details });
	/** This session's board name: the reply address a delegated session sends its "done:" to. */
	const myName = () => board().find(p => p.session && p.session === me)?.name ?? (pi as { getSessionName?: () => string | undefined }).getSessionName?.();
	type P = { name?: string; cwd?: string; role?: unknown; brief?: string };
	const list = () => {
		sync();
		const rows = [...tracked.values()].map(s => `${s.name} (${s.kind === "assigned" ? `assigned ${clock(s.at)}: ${s.task}` : `${s.role}, ${s.cwd}`}): ${s.done ? "done" : s.gone ? "stopped" : asleep(s.name) ? "asleep" : "live"}`);
		return text(rows.join("\n") || "No sessions tracked from here.");
	};
	// eslint-disable-next-line complexity -- the end flow validates, closes, then confirms three independent states.
	const end = async (raw?: string) => {
		const name = raw?.trim(), target = name ? board().find(p => p.name === name) ?? asleep(name) : undefined;
		if (!target?.session) throw new Error(`${name ?? "(no name)"} is not a live session on the board.`);
		if (target.session === me) throw new Error("Cannot end your own session; ask another session.");
		const hub = host().hub;
		if (!hub) throw new Error(`${need("end")}; close the tab or process yourself.`);
		const token = readFileSync(process.env.PHI_REMOTE_TOKEN_PATH ?? hub.tokenPath, "utf8").trim();
		const status = (await hubRequest(`/api/sessions/${encodeURIComponent(target.session)}`, { token, timeoutMs: 3000 })).body as { meta?: { busy?: boolean; jobs?: number; subagents?: { running?: boolean }[]; question?: unknown } };
		if (!status) throw new Error(`session end: the hub gave no readable state for ${name}; nothing was closed.`);
		if (status?.meta?.busy || status?.meta?.jobs || status?.meta?.subagents?.some(w => w.running) || status?.meta?.question) throw new Error(`${name} is busy, has jobs/workers, or has a question waiting; refusing without force.`);
		const before = target.session;
		const res = await hubRequest(`/api/sessions/${encodeURIComponent(before)}/action`, { token, body: { action: "close" }, timeoutMs: 5000 });
		if (!res.ok) throw new Error(`session end failed for ${name}: hub returned ${res.status}`);
		for (let i = 0; i < 20; i++) { if (!(await livePiPid(before, host().tmux))) { if (!board().some(p => p.session === before)) { chat?.endSleep(name!); close(name!, "done"); return text(`Ended ${name}; the saved session remains available for resume.`); } } await new Promise(r => setTimeout(r, 250)); }
		throw new Error(`session end not confirmed for ${name}: the Pi or board row remains.`);
	};
	const drop = (raw?: string) => {
		const name = raw?.trim(), s = name ? tracked.get(name) : undefined;
		if (!s || s.done || s.gone) throw new Error(`${name ?? "(no name)"} is not tracked (session list shows what is).`);
		close(s.name, "dropped");
		return text(`Dropped ${s.name}: no longer on the check clock.`);
	};
	/** Sends the task, and wakes the session when it sleeps; -> what to say about that. */
	const hand = async (send: Send, from: string, name: string, task: string, live: boolean): Promise<string> => {
		let why = "";
		const wake = async () => await host().wake?.(name).catch((e: Error) => { why = `: ${e.message}`; return false; });
		send(from, name, task);
		if (live) { chat?.wakeIfItFellAsleep(name, chat.chatRoot(), wake).unref(); return ""; }
		return await wake() ? "; it was asleep and is waking up" : `; it is asleep and could not be woken now${why}, so it reads this when it wakes`;
	};
	const assign = async (raw?: string, rawTask?: string) => {
		const name = raw?.trim(), task = rawTask?.trim();
		if (!name || !task) throw new Error("assign needs name and task.");
		const live = board().some(p => p.name === name);
		if (!live && !(host().wake && asleep(name))) throw new Error(`${name} is not running; use chat send with wake:true or start it.`);
		const from = myName();
		if (!from) throw new Error("This session is not on the chat board, so no done: could reach it.");
		const send = deps.send ?? chat?.send;
		if (!send) throw new Error("chat is not loaded; assign needs it to send the task.");
		const how = await hand(send, from, name, task, live);
		track({ kind: "assigned", name, task: summary(task), at: now() });
		return text(`Assigned to ${name} (sent as a chat message${how}). It is open on the check clock until it sends you "done: ..." or leaves the board.`, { name });
	};
	/** What a start is asked for, checked: no name takes the folder's, and a name in use is refused. */
	const wanted = (params: P) => {
		const { brief } = params, cwd = params.cwd?.trim(), name = params.name?.trim() || (cwd && chat ? chat.slug(chat.nameBase(cwd)) : undefined), role: Role = (params.role as Role | undefined) ?? "plain";
		if (!name || !cwd || !brief?.trim()) throw new Error("start needs cwd and brief, and a name when chat is not loaded.");
		if (!/^[a-z0-9._-]+$/.test(name)) throw new Error("name: lowercase letters, digits, . _ - only.");
		if (board().some(p => p.name === name) || asleep(name)) throw new Error(`A live session is already named ${name}; assign it work with session assign.`);
		return { cwd, name, role, brief };
	};
	const start = async (params: P) => {
		const { cwd, name, role, brief } = wanted(params);
		const begin = host().start;
		if (!begin) throw new Error(`${need("start")}. Start the session yourself in a terminal: PHI_AGENT=${role} pi --name ${name}.`);
		const id = randomUUID(), deskId = desk(), tmuxName = name.replaceAll(".", "_"); // tmux allows no "." in a name
		const lead = leadByFolder(cwd, [...board(), ...(chat?.asleepPeers() ?? [])], me)?.session ?? me;
		const bad = folderProblem(cwd, leadOf(role, deskId), name, homedir(), readKnobs().session.folderExceptions);
		if (bad) throw new Error(bad);
		const repoKey = await keyForCwd(cwd);
		const holder = await liveHolderFor(repoKey, { sessionId: me, pid: process.pid }, host().tmux);
		if (holder) throw new Error(`repo ${repoKey} is held by ${holder.name} (${holder.sessionId}); give it the task or a worker`);
		await begin({ path: full(cwd, homedir()), id, name, tmuxName, prompt: brief, parent: parentOf(role, lead, deskId), role });
		track({ kind: "started", name, role, cwd, id, task: summary(brief), at: now() });
		return text(`Started ${name} (${role}) in tmux: tmux ${(host().tmux ?? []).join(" ")} attach -t =${tmuxName}. It is open on the check clock until it sends you "done: ..." or stops.`, { name, role, id });
	};
	pi.registerTool({
		name: "session",
		label: "Session",
		description: "Tracked work on long-lived Pi sessions, on the shared check clock (30 and 60 min; `check` sets the next). " +
			"start: a new session in tmux (name = its board name, default its folder's, cwd, role plain | meta | desk, brief = its first prompt); its parent is the session in the nearest folder above, a desk has none, a meta goes under the desk; a live name, a cwd outside this session's folder, or a folder that is full (Phi's sessions.perFolder; the refusal names its session, so assign it the work) is refused. " +
			"restart: resume by exact board name in place. Refuses self, active turns, jobs or workers (force overrides activity only). " +
			"assign: hand a task to a session already on the board (name, task); the task goes as a chat message. " +
			"Each is open until it sends you a chat message starting with \"done:\" or leaves the board; drop (name) stops tracking without a done. list: what is tracked. " +
			"Delegate tracked work here; use chat for replies, fyi and coordination.",
		promptSnippet: "Start a session or assign it work; tracked on the check clock until it says done:",
		parameters: Type.Object({
			action: StringEnum(["start", "assign", "list", "drop", "end", "restart"] as const),
			name: Type.Optional(Type.String({ minLength: 1, maxLength: 40, description: "start: the new board name (default: its folder's name). assign, drop, restart: a session's board name." })),
			force: Type.Optional(Type.Boolean({ description: "restart: interrupt a turn and risk losing running workers." })),
			cwd: Type.Optional(Type.String({ description: "start: its working directory." })),
			role: Type.Optional(StringEnum(["plain", "meta", "desk"] as const)),
			brief: Type.Optional(Type.String({ description: "start: the first prompt." })),
			task: Type.Optional(Type.String({ description: "assign: the task, sent as a chat message (the message shape applies)." })),
		}),
		async execute(_id, params) {
			if (params.action === "restart") {
				const restart = host().restart;
				if (!restart) throw new Error(`${need("restart")}; resume it yourself with pi --session <id>.`);
				return text(await restart(params.name, me, params.force));
			}
			return params.action === "list" ? list() : params.action === "drop" ? drop(params.name) : params.action === "end" ? end(params.name) : params.action === "assign" ? assign(params.name, params.task) : start(params);
		},
	});
}
