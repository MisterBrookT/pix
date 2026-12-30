// pix asks whoever is in this session to act (docs/interface.md): start, wake, restart or end a session, or reach the workflows.
// Someone answers with a promise, or nobody does and the caller acts itself. Only the new names: nobody heard these before.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface Asks {
	"session:start": { id: string; cwd: string; name: string; tmuxName: string; prompt: string; parent: string; role: string };
	"session:wake": { id: string; cwd: string; name: string };
	"session:restart": { id: string; cwd: string; name: string; parent: string; force: boolean; caller: string };
	"session:end": { id: string; name: string };
	"workflows:request": { path: string; body?: unknown };
}
type Bus = { events?: Partial<ExtensionAPI["events"]> };

/** The answer, or undefined when nobody took it. A rejected answer is the result: never try a second way after it, that could
 *  start a session twice. */
export function ask<K extends keyof Asks>(pi: Bus | undefined, what: K, fields: Asks[K]): Promise<unknown> | undefined {
	let taken: Promise<unknown> | undefined, open = true;
	const answer = (p: unknown) => {
		if (!open || taken) return false;
		taken = Promise.resolve(p);
		return true;
	};
	pi?.events?.emit?.(`pix:${what}`, { ...fields, answer });
	open = false;
	return taken;
}
