import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Write a JSON file in one step, readable by you only; a link stays a link. */
export function replaceJson(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	const target = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? realpathSync(path) : path;
	const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
	try { writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" }); renameSync(tmp, target); }
	finally { rmSync(tmp, { force: true }); }
}
