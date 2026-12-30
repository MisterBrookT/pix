// Phi-only: loaded by the Phi host (never by plain Pi), which hands it to the session plugin on `phi:host:session`.
// Everything here may import the Phi base (core/*) and the agents desk: tmux, the hub, restart.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { hubTokenPath } from "../shared/hub-address.ts";
import { hubRequest, type HubAnswer } from "../shared/hub-request.ts";
import { tmuxServer } from "../shared/tmux-server.ts";
import { startAsleep } from "../chat/wake.ts";
import { chatRoot } from "../chat/chat.ts";
import { deskNow } from "../agents/desk.ts";
import { restart } from "./restart.ts";
import type { NewSession, SessionHost } from "./index.ts";

/** Phi's hub starts every new session, so its limit per folder holds for this one too; its refusal is told as it is. */
export async function startByHub(o: NewSession, timeoutMs = 20_000): Promise<void> {
	const ask = () => hubRequest("/api/launch", { token: readFileSync(process.env.PHI_REMOTE_TOKEN_PATH ?? hubTokenPath, "utf8").trim(), body: o, timeoutMs });
	let r: HubAnswer;
	// Asked again after a lost answer: the hub starts one session per id.
	try { r = await ask().catch(ask); }
	catch (e) { throw new Error(`Phi's server did not answer (${e instanceof Error ? e.message : String(e)}). Look at the board before you try again: the session may have started.`); }
	if (r.status !== 202) throw new Error((r.body as { error?: string } | undefined)?.error ?? `Phi's server refused the start (${r.status}).`);
}

export const host = (pi: Pick<ExtensionAPI, "events">): SessionHost => ({
	start: startByHub,
	get tmux() { return tmuxServer(); },
	hub: { tokenPath: hubTokenPath },
	restart: (name, caller, force) => restart(name, caller, force),
	desk: deskNow,
	wake: name => startAsleep(name, chatRoot(), Date.now(), { pi }),
});
