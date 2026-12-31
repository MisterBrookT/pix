// The session hooks other programs may use (docs/interface.md), as `pix:<name>`. phi also sends and hears them as `phi:<name>`, for pix
// versions from before 2027; it sends the same object under both, so pix hears it once.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The bus, or a test's part of one. */
type Bus = { events?: Partial<ExtensionAPI["events"]> };
export type Hook = "question:open" | "question:close" | "question:answer" | "background-changed" | "background-job-end" | "brook-input"
	| "busy:query" | "background-state:query" | "auto-model:query" | "role-tools:query" | "capability-actions:query" | "services:query";

export function emitHook(pi: Bus, hook: Hook, data: object): void {
	pi.events?.emit?.(`pix:${hook}`, data);
}

/** Returns the way to stop listening. */
export function onHook(pi: Bus, hook: Hook, handle: (data: unknown) => unknown): () => void {
	const off = pi.events?.on?.(`pix:${hook}`, data => handle(data)); // the bus catches what an async handler rejects with
	return () => { off?.(); };
}
