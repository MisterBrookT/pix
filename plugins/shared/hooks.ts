// The session hooks other programs may use (docs/interface.md). While old and new versions run side by side, each goes out as
// `pix:<name>` and as its old name `phi:<name>`, with the same object; a listener takes both and handles each object once.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The bus, or a test's part of one. */
type Bus = { events?: Partial<ExtensionAPI["events"]> };
export type Hook = "question:open" | "question:close" | "question:answer" | "background-changed" | "background-job-end" | "brook-input"
	| "busy:query" | "background-state:query" | "auto-model:query" | "role-tools:query" | "capability-actions:query" | "services:query";
const names = (hook: Hook) => [`pix:${hook}`, `phi:${hook}`];

export function emitHook(pi: Bus, hook: Hook, data: object): void {
	for (const name of names(hook)) pi.events?.emit?.(name, data);
}

/** Returns the way to stop listening. */
export function onHook(pi: Bus, hook: Hook, handle: (data: unknown) => unknown): () => void {
	const seen = new WeakSet<object>();
	const offs = names(hook).map(name => pi.events?.on?.(name, data => {
		if (data && typeof data === "object") { if (seen.has(data)) return; seen.add(data); }
		return handle(data); // the bus catches what an async handler rejects with
	}));
	return () => { for (const off of offs) off?.(); };
}
