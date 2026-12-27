// The files that running Pi processes keep, one per process: <folder>/<pid>.json {pid, root, loadedAt, ...}.
// A normal end deletes the file; a crash cannot. 2026-12-27: one stayed after an out-of-memory crash, macOS gave its pid to a
// system service a day later, and the dead session counted as running. So every reader takes the files from here.
// The same file is in two repos: only node imports, and nothing about either of them.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/** A process is older than the file it writes. The minute is for a clock that was set back in between. */
const CLOCK_MS = 60_000;
/** Injected by tests. `alive`: false only for "no such process". `starts`: when each process started (ms); a missing one is not known. */
export interface Processes { alive?: (pid: number) => boolean; starts?: (pids: number[]) => Map<number, number> }
/** `record` is undefined when the file is no JSON object: the process runs, but from where is not known. */
export interface RunFile<T> { pid: number; file: string; record: T | undefined }

const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; } };
/** From one `ps`, in UTC. A restart in place (exec) keeps the start time. */
function startsOf(pids: number[]): Map<number, number> {
	const out = spawnSync("ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], { encoding: "utf8", timeout: 5_000, env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }).stdout ?? "";
	return new Map([...out.matchAll(/^\s*(\d+)\s+(.+?)\s*$/gm)].map(m => [Number(m[1]), Date.parse(`${m[2]} UTC`)] as const).filter(([, at]) => Number.isFinite(at)));
}
const read = (file: string) => { try { return { text: readFileSync(file, "utf8"), at: statSync(file).mtimeMs }; } catch { return undefined; } };
const parse = (text: string) => { try { const v: unknown = JSON.parse(text); return v && typeof v === "object" ? v : undefined; } catch { return undefined; } };

/** Every file, and whether the process that wrote it still runs. When that is not known it counts as running: a version in use must not be deleted. */
function all(dir: string, { alive = isAlive, starts = startsOf }: Processes) {
	let names: string[]; try { names = readdirSync(dir); } catch { return []; }
	const found = names.flatMap(name => {
		const pid = Number(/^(\d+)\.json$/.exec(name)?.[1]), file = join(dir, name), was = pid ? read(file) : undefined;
		return was ? [{ pid, file, text: was.text, at: was.at, record: parse(was.text), there: alive(pid) }] : [];
	});
	const there = found.filter(f => f.there).map(f => f.pid), started = there.length ? starts(there) : new Map<number, number>();
	return found.map(f => {
		const loadedAt = (f.record as { loadedAt?: unknown } | undefined)?.loadedAt, wrote = typeof loadedAt === "number" ? loadedAt : f.at;
		return { ...f, runs: f.there && !((started.get(f.pid) ?? 0) > wrote + CLOCK_MS) };
	});
}

/** The files of the processes that still run. Not those of a process that is gone, or whose pid now belongs to a later one. */
export const runFiles = <T extends object>(dir: string, processes: Processes = {}): RunFile<T>[] =>
	all(dir, processes).filter(f => f.runs).map(({ pid, file, record }) => ({ pid, file, record: record as T | undefined }));

/** Deletes the others. -> how many. One that changed since it was read stays: a new Pi may just have got that pid. */
export function dropStaleRunFiles(dir: string, processes: Processes = {}): number {
	return all(dir, processes).filter(f => {
		if (f.runs || read(f.file)?.text !== f.text) return false;
		try { unlinkSync(f.file); return true; } catch { return false; }
	}).length;
}
