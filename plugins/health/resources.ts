// Machine resource checks for the health runner: memory pressure and free disk (with hysteresis). Limits: settings.ts.
// brook 2027-01-01: memory only when it is critical or does not clear by itself. A process or swap that grows fast is no alert of
// its own; the text names it as the likely cause.
// hub 12-14: swap used alone is not a trigger; on a 16 GB Mac it sits at 5-10 GB for days with half the memory free.
// Readers are injected so tests use fakes; the state lives in phi.db kv.
import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";
import { limitsOf } from "./settings.ts";

const GB = 1024 ** 3;
const MIN = 60_000;
const PRESSURE_WARN = 2; // kern.memorystatus_vm_pressure_level: 1 normal, 2 warn, 4 critical
export const PRESSURE_CRITICAL = 4;
const RUN_MINUTES = 10; // the health runner's interval (runner.ts healthRun, ~9-10 min)
const PROC_GROWTH_BYTES = 3 * GB; // one process growing this much RSS...
const PROC_WINDOW_MS = 12 * MIN; // ...within ~10 min (one runner interval plus slack)
const SWAP_GROWTH_BYTES = 4 * GB; // swap growing this much...
const SWAP_WINDOW_MS = 32 * MIN; // ...within ~30 min
const TOP_PROCS = 10; // processes kept per sample
export const MEMORY_SAMPLES = 3; // good runner samples in a row to close the alert
const DISK_VOLUME = "/System/Volumes/Data";
// Where the last memory sample window and the disk alert state live. The Phi health runner keeps them in phi.db kv
// (runner.ts passes state/save); without it they stay in memory for this process.
let memoryState: MemoryState | undefined, diskAlert = false;

export type Proc = { pid: number; rss: number; comm: string };
export type MemorySample = { at: number; pressure: number; swapUsed: number; procs: Proc[] };
type Past = { at: number; swap: number; procs: Proc[] };
export type MemoryState = { warn: number; good: number; alert: boolean; critical?: boolean; history: Past[] };
const gb = (b: number) => (b / GB).toFixed(1);

/** The likely cause: what grew fast, else the biggest process. */
function cause(s: MemorySample, history: Past[]): string {
	const parts: string[] = [], recent = history.filter(h => s.at - h.at <= PROC_WINDOW_MS);
	const grown = s.procs.map(p => {
		const before = recent.map(h => h.procs.find(q => q.pid === p.pid && q.comm === p.comm)?.rss).filter((r): r is number => r !== undefined);
		return { p, growth: before.length ? p.rss - Math.min(...before) : 0 };
	}).filter(x => x.growth > PROC_GROWTH_BYTES).sort((a, b) => b.growth - a.growth);
	for (const { p, growth } of grown) parts.push(`pid ${p.pid} ${p.comm} at ${gb(p.rss)} GB, +${gb(growth)} GB in ~${RUN_MINUTES} min`);
	const swaps = history.filter(h => s.at - h.at <= SWAP_WINDOW_MS).map(h => h.swap);
	if (swaps.length && s.swapUsed - Math.min(...swaps) > SWAP_GROWTH_BYTES) parts.push(`swap grew +${gb(s.swapUsed - Math.min(...swaps))} GB to ${gb(s.swapUsed)} GB in ~30 min`);
	const top = [...s.procs].sort((a, b) => b.rss - a.rss)[0];
	if (!parts.length && top) parts.push(`biggest: pid ${top.pid} ${top.comm} at ${gb(top.rss)} GB`);
	return parts.join(", ");
}

type Answer = { fail?: string; skip?: boolean };
/** One sample per runner run, for two rules. `critical`: at once, until the pressure is normal again. `held`: the pressure stayed above
 *  normal for the rule's minutes; it closes after MEMORY_SAMPLES good samples in a row, and is not told beside a critical one. Keeps the
 *  last ~30 min of swap and top-process RSS. */
export function checkMemory(o: { read: () => MemorySample; state?: () => MemoryState | undefined; save?: (s: MemoryState) => void }): { held: Answer; critical: Answer } {
	const raw = (o.state ?? (() => memoryState))(), s = o.read();
	const prev: MemoryState = { warn: 0, good: 0, alert: false, ...raw, history: Array.isArray(raw?.history) ? raw.history : [] };
	const short = s.pressure >= PRESSURE_WARN, warn = short ? prev.warn + 1 : 0, good = short ? 0 : prev.good + 1;
	const minutes = limitsOf("memory").minutes!, critical = s.pressure >= PRESSURE_CRITICAL || (short && !!prev.critical);
	const alert = warn > minutes / RUN_MINUTES || (prev.alert && good < MEMORY_SAMPLES);
	const why = cause(s, prev.history);
	const quiet = [critical, alert && !short].includes(true); // the critical rule speaks, or it is getting better: no news
	(o.save ?? (st => { memoryState = st; }))({ warn, good, alert, critical, history: [...prev.history.filter(h => s.at - h.at <= SWAP_WINDOW_MS), { at: s.at, swap: s.swapUsed, procs: [...s.procs].sort((a, b) => b.rss - a.rss).slice(0, TOP_PROCS) }] });
	return {
		critical: critical ? { fail: `memory: critically short; ${why}; close heavy apps or sessions` } : {},
		held: quiet ? { skip: true } : alert ? { fail: `memory: short for over ${minutes} min; ${why}; close heavy apps or sessions` } : {},
	};
}

/** Free space on the data volume, with the biggest folders (`hints`, told whether the alert just started); opens and closes at the rule's limits. */
export async function checkDisk(o: { freeBytes: () => number; hints?: (started: boolean) => string[] | Promise<string[]>; swapBytes?: () => number; alerting?: () => boolean; save?: (a: boolean) => void }) {
	const l = limitsOf("disk"), free = o.freeBytes(), was = (o.alerting ?? (() => diskAlert))();
	const alert = free < l.belowGB! * GB || (was && free < l.clearGB! * GB);
	(o.save ?? (a => { diskAlert = a; }))(alert);
	if (!alert) return {};
	const hints = await (o.hints ?? (() => []))(!was);
	let swap = 0; try { swap = (o.swapBytes ?? (() => 0))(); } catch { /* a hint only */ }
	return { fail: `disk: ${gb(free)} GB free on the data volume (alert below ${l.belowGB} GB); biggest Phi dirs: ${hints.length ? hints.join(", ") : "none found"}${swap ? `; swap files take ${gb(swap)} GB (they shrink after a restart)` : ""}` };
}

const sysctl = (name: string) => execFileSync("sysctl", ["-n", name], { encoding: "utf8" }).trim();
const UNIT: Record<string, number> = { K: 1024, M: 1024 ** 2, G: GB };
export function parseSwap(text: string): { used: number; total: number } {
	const v = (k: string) => { const m = text.match(new RegExp(`${k} = ([\\d.]+)([KMG])`)); if (!m) throw new Error(`cannot read ${k} from vm.swapusage: ${text}`); return Number(m[1]) * UNIT[m[2]]; };
	return { used: v("used"), total: v("total") };
}
/** `ps -axo pid=,rss=,comm=` lines (RSS in KB) -> processes. */
export function parsePs(text: string): Proc[] {
	return text.split("\n").map(l => l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(m => !!m)
		.map(m => ({ pid: Number(m![1]), rss: Number(m![2]) * 1024, comm: m![3].replace(/^.*\//, "") }));
}
export const readMemory = (): MemorySample => ({
	at: Date.now(),
	pressure: Number(sysctl("kern.memorystatus_vm_pressure_level")),
	swapUsed: parseSwap(sysctl("vm.swapusage")).used,
	procs: parsePs(execFileSync("ps", ["-axo", "pid=,rss=,comm="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })),
});
/** When the Mac last woke from sleep (ms; its start when it has not slept), or 0 where there is no such value. */
export function readWakeMs(read = sysctl): number {
	const ms = (name: string) => { try { return 1000 * Number(/sec = (\d+)/.exec(read(name))?.[1] ?? 0); } catch { return 0; } };
	return ms("kern.waketime") || ms("kern.boottime"); // macOS says 0 as the wake time until its first sleep
}
/** Swap files on disk (vm.swapusage total = the sum of /System/Volumes/VM/swapfile*). */
export const readSwapBytes = (): number => parseSwap(sysctl("vm.swapusage")).total;
export const readFreeBytes = (): number => { const s = statfsSync(DISK_VOLUME); return s.bavail * s.bsize; };
