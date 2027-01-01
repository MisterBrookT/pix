// The two background jobs whose stop nothing told (tools 2026-12-26): the 4u daemon and msgsync, which brings 4u its WeChat
// messages. An alert's text holds no age or count: a changed text is a new alert (chat/alert.ts).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { kvDel, kvGet, kvSet } from "../shared/phidb.ts";
import { limitsOf, readSettings } from "./settings.ts";
import { quietly } from "../shared/stale.ts";

type Answer = { fail?: string; skip?: boolean };
// After a wake msgsync gets two runs (one every 15 min), as the first can fail before the network is back.
const AFTER_WAKE_MS = 45 * 60_000, LIMIT_MS = 60_000;

/** `tick`: the start of the last finished round (foryou.db meta). Late = 3 rounds, at least the rule's hours. */
export function checkDaemon(o: { tick: string | undefined; everyMs: number; wokeAt: number }, now = Date.now()): Answer {
	const at = Date.parse(o.tick ?? ""), late = Math.max(limitsOf("4u-daemon").hours! * 3_600_000, 3 * o.everyMs);
	if (!Number.isFinite(at)) return { skip: true };
	if (now - at <= late) return {};
	if (now - o.wokeAt <= late) return { skip: true };
	return { fail: "the 4u daemon has finished no round for over an hour, so 4u gets nothing new; see ~/.phi/proactive/daemon.log" };
}

/** msgsync's own `check` exits 1 on a sync older than 90 min or a backup older than 48 h, and prints a FAIL line for each. */
export async function checkMsgsync(o: { wokeAt: number; home?: string; limitMs?: number }, now = Date.now()): Promise<Answer> {
	const home = o.home ?? homedir(), script = join(home, "workspace/msgsync/msgsync.py");
	if (!existsSync(script)) return existsSync(join(home, "data/msg/msg.db")) ? { fail: `msgsync is missing (${script}), so no new WeChat or Feishu messages are saved` } : { skip: true };
	const r = await new Promise<{ ok: boolean; out: string }>(done => {
		execFile("python3", [script, "check"], { timeout: o.limitMs ?? LIMIT_MS, killSignal: "SIGKILL", encoding: "utf8" }, quietly((e: Error | null, out: string) => done({ ok: !e, out })));
	});
	if (r.ok) return {};
	if (now - o.wokeAt <= AFTER_WAKE_MS) return { skip: true };
	const bad = [...r.out.matchAll(/^(\S+)\s+FAIL\b/gm)].map(m => m[1]);
	return { fail: bad.length ? `msgsync is late or failing: ${bad.join(", ")}; run: python3 ${script} check` : `msgsync's check did not run; run: python3 ${script} check` };
}

const SERVER_DOWN = "health-server-down", PING_MS = 5_000;
const answers = async (url: string) => { try { return (await fetch(url, { signal: AbortSignal.timeout(PING_MS) })).ok; } catch { return false; } };
/** The address in health.json `server` (2027-01-02): another program that sends its own alerts, as phi's server does, cannot tell that
 * it is down itself. A restart is no news: it must be down at two looks, the rule's minutes apart. No `server` = nothing is asked. */
export async function checkServer(now = Date.now(), ask = answers): Promise<Answer> {
	const { server, rules } = readSettings();
	if (!server || await ask(server)) { kvDel(SERVER_DOWN); return {}; }
	const since = kvGet(SERVER_DOWN, 0);
	if (!since) { kvSet(SERVER_DOWN, now); return { skip: true }; }
	return now - since < rules.server!.limits.minutes! * 60_000 ? { skip: true } : { fail: `${server} does not answer, so the alerts that come from there are not sent either` };
}
