// What roles need beyond a prompt: the desk claim and its board links, the workflows switch, and the refusal to claim a role in the real home from a check.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { homeRefusal } from "../shared/phi-home.ts";
import { claimDesk, deskClaimedAt, deskNow, isLive, leaveDesk, linkMetas, linkUnderDesk } from "./desk.ts";
import { workflowClient } from "./run.ts";
import { workflowsOn } from "./settings.ts";
import type { AgentsParts } from "./index.ts";

export const agentsParts = (pi: Pick<ExtensionAPI, "events">): AgentsParts => ({
	hub: workflowClient(pi),
	workflowsOn,
	homeRefusal,
	desk: { now: deskNow, claimedAt: deskClaimedAt, claim: claimDesk, leave: leaveDesk, isLive, linkMetas, linkUnderDesk },
});
