// Session sleep: phi ends the process of a session nobody uses and starts it again when it is needed. It first asks each plugin
// on the session's bus whether something still runs. The names match phi's plugins/core/busy.ts. Tests: tests/shared/sleep.test.mjs.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { onHook } from "./hooks.ts";

/** `busy`: why the process must stay. `due`: when this session next acts by itself (epoch ms); phi starts it again then. */
export function onBusy(pi: Pick<ExtensionAPI, "events">, name: string, answer: () => { busy?: string; due?: number }): void {
	onHook(pi, "busy:query", bag => { (bag as Record<string, unknown>)[name] = answer(); });
}
/** This process ends because the session goes to sleep, not because it is over. */
export const sleeping = () => process.env.PHI_SLEEPING === "1";
