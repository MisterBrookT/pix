import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { readKnobs } from "../shared/config.ts";
import { registerRenderer } from "../shared/message-renderer.ts";
import { interval, stopInterval } from "../shared/timers.ts";
import { usage, type HealthParts } from "./home.ts";
import { savedAt, savedView } from "./saved-views.ts";
import { runnerParts } from "./runner-parts.ts";
import { viewsRun } from "./child.ts";
import { renderText } from "./view.ts";
import { isBrookText, isEvening, hourKey, warnText, fileWarned, loadConfig, type HealthConfig, type WarnStore } from "./rules.ts";
import { promptRecap, realPromptRecapSources, type ReleaseRow } from "./prompt-recap.ts";

/**
 * What `knobs.healthRunner` adds (runner-parts.ts): the runner that routes alerts to their owning sessions, the CPU/memory rows, the
 * GitHub dev cache and the slash-command counts. Without it: the evening warning, /health (agents, mac, rhythm) and /prompt-recap.
 */
export interface RunnerParts {
	warned: WarnStore;
	log(entry: Record<string, unknown>): void;
	parts(): HealthParts;
	blockers(): string[];
	/** The real release status (candidate, live, gate reason with time, live stability), from scripts/release-status.ts. */
	release(): ReleaseRow;
	/** Records the proc-usage row each minute: `every` runs `fn` on that timer. */
	startUsage(who: () => { session?: string; name?: string; cwd?: string }, every: (fn: () => void, ms: number) => unknown): void;
	/** One health-runner tick (checks, builds, outages, dev refresh). */
	run(): void;
	watchSlashCommands(pi: ExtensionAPI, ctx: ExtensionContext): void;
	recordPrOwner(event: unknown, session?: string, parent?: string): void;
}

export const MSG = "phi-health";
/** Messages only brook sees: on screen, never in a model request. "phi-time" is in old sessions. */
const ONLY_BROOK = new Set([MSG, "phi-time"]);
const ONLY_YOU = "only you";
const TICK_MS = 60_000, SAVE_EVERY_MS = 10 * 60_000;

export default function health(pi: ExtensionAPI, opts: { now?: () => Date; config?: () => HealthConfig; log?: (e: Record<string, unknown>) => void; warned?: WarnStore; runner?: () => Partial<RunnerParts> } = {}) {
  // Asked at each use: the setting applies without a reload.
  const runner = opts.runner ?? ((): Partial<RunnerParts> => readKnobs().healthRunner ? runnerParts : {});
  const now = opts.now ?? (() => new Date());
  const config = opts.config ?? (() => loadConfig(readKnobs().health));
  const log = opts.log ?? ((e: Record<string, unknown>) => runner().log?.(e));
  const fileStore = fileWarned();
  const warned: WarnStore = opts.warned ?? { last: () => (runner().warned ?? fileStore).last(), mark: k => (runner().warned ?? fileStore).mark(k) };
  const say = (text: string) => pi.sendMessage({ customType: MSG, content: text, display: true, details: { text } }, { triggerTurn: false });
  pi.on("session_start", (_e, ctx) => {
    runner().watchSlashCommands?.(pi, ctx); // the slash usage counts /health agents usage shows (from /pulse)
    // brook 11-20: CPU/memory monitor, one row a minute in phi.db (health/usage-store.ts).
    if (!opts.now) try { runner().startUsage?.(() => ({ session: ctx.sessionManager?.getSessionId?.(), name: ctx.sessionManager?.getSessionName?.(), cwd: ctx.cwd }), (fn, ms) => interval("proc-usage", fn, ms, pi)); } catch {}
    // brook 12-05 (B v2): the health runner (health/runner.ts), the one writer of system alerts on 4u; every session
    // ticks it, kv health-run-at keeps it to one run per ~10 min. Subagent children never run it.
    if (!opts.now && !process.env.PI_SUBAGENT_CHILD) interval("health-run", () => runner().run?.(), TICK_MS, pi);
  });
  // brook 12-19: /health is one home with subviews (home.ts), replacing /pulse: summary, dev, <repo>, agents, mac, rhythm.
  // Display only: the last saved result (saved-views.ts), so it opens at once. Without the runner, asking starts a new one.
  pi.registerCommand?.("health", { description: `Health home: summary; ${usage()}`, handler: async (args: string) => {
    const text = renderText(savedView(args));
    if (!opts.now && !runner().run && Date.now() - savedAt() > SAVE_EVERY_MS) viewsRun(true).catch(() => { /* logged by runChild */ });
    pi.sendMessage({ customType: MSG, content: text, display: true, details: { text } }, { triggerTurn: false });
  } });
  pi.registerCommand?.("prompt-recap", { description: "Read-only recap of local jobs, sessions, cached PR/CI, release state, blockers and today's local git evidence", handler: async (_args: string, ctx: ExtensionContext) => {
    const text = promptRecap(realPromptRecapSources(pi, ctx.cwd, { dev: runner().parts?.().dev, blockers: runner().blockers, release: runner().release }));
    pi.sendMessage({ customType: MSG, content: text, display: true, details: { text } }, { triggerTurn: false });
  } });
  pi.registerCommand?.("health-runner", { description: "Say whether the health runner (alerts to owning sessions) is active here", handler: async (_args: string, ctx: ExtensionContext) => {
    ctx.ui.notify(runner().run ? "health runner: on" : "health runner: off. \"healthRunner\": true under `knobs` in config.json turns it on.", "info");
  } });
  // Issue #155: a PR opened by any session or worker gets an owner record, so its red build reaches the opener and the lead.
  pi.on("tool_result", (event, ctx) => { try { runner().recordPrOwner?.(event, ctx.sessionManager?.getSessionId?.(), process.env.PI_SUBAGENT_PARENT_SESSION); } catch {} return undefined; });
  pi.on("session_shutdown", () => { stopInterval("proc-usage"); stopInterval("health-run"); });
  pi.on("input", (event, _ctx) => {
    const d = now(), c = config();
    // brook 11-09: a subagent child's task prompt comes from a session, never from brook typing; it never warns.
    if (process.env.PI_SUBAGENT_CHILD || !isBrookText(event.text) || !isEvening(d, c)) return { action: "continue" as const };
    // brook 11-19: nothing is blocked; the first message in each clock hour (any session) shows one warning.
    // brook 11-20: no 'work late' override; health only warns.
    try { const k = hourKey(d); if (warned.last() !== k) { warned.mark(k); say(warnText(d)); log({ warned: k, source: event.source }); } } catch {}
    return { action: "continue" as const };
  });
  // brook 11-09: health text is for brook only; no request to the model carries it.
  // brook 11-10: every display-only type is filtered, not just health: the host knows the whole list, plain Pi has this one.
  const dropOnly = (messages: readonly any[]) => { const kept = messages.filter(m => !ONLY_BROOK.has(m?.customType)); return kept.length === messages.length ? undefined : { messages: kept }; };
  pi.on("context", (event: any) => dropOnly(event.messages));
  // brook 11-10 "why you still know it": compaction summarized them into the summary; strip them before it summarizes.
  pi.on("session_before_compact", (event: any) => {
    const p = event?.preparation; if (!p) return;
    for (const k of ["messagesToSummarize", "turnPrefixMessages"]) if (Array.isArray(p[k])) p[k] = dropOnly(p[k])?.messages ?? p[k];
  });
  // brook 11-10: on the Mac, an "only you" tag and a muted colour set it apart from text the agent sees.
  registerRenderer(pi, MSG, (m: any, _o: any, theme: any) => new Text(`${theme.bg("selectedBg", theme.fg("muted", ` ${ONLY_YOU} `))}\n${theme.fg("dim", String(m.content ?? ""))}`, 0, 0));
}
