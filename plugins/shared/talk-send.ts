// pi.sendMessage behind talk mode. The queue holds content as unknown; pi.sendMessage takes a string or a list of
// text and image parts, so the content is narrowed back here (every caller sends one of those two).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { guard } from "./host-services.ts";
import { sendKept } from "./kept.ts";
import { talkOn, talkSend } from "./talk.ts";

type Message = Parameters<ExtensionAPI["sendMessage"]>[0];
type Options = Parameters<ExtensionAPI["sendMessage"]>[1];
const content = (c: unknown): Message["content"] => typeof c === "string" ? c : Array.isArray(c) ? c : String(c ?? "");

type TalkSend = Parameters<typeof talkSend>[0];
/** What talk mode sends with: now, or for the whole queue when it ends. */
export const keptVia = (pi: Pick<ExtensionAPI, "sendMessage" | "events">): TalkSend => (x, o) =>
	sendKept(pi, { customType: x.customType, content: content(x.content), display: x.display === true, details: x.details }, o);
/** `pix:talk:hold` (2027-01-02: the queue has one owner, pix): another program asks before it sends a message that may wait. `held: true` =
 * pix has it, and delivers it when /talk ends; anything else = it sends the message itself. A hook from before a /reload may still hear it, so the first one counts. */
export function answerTalkHold(pi: Pick<ExtensionAPI, "sendMessage" | "events">): void {
	pi.events?.on?.("pix:talk:hold", (q: unknown) => {
		const x = q as { message?: Message; options?: Options; held?: boolean } | undefined;
		if (!x?.message || typeof x.message.customType !== "string" || x.held || !talkOn()) return;
		talkSend(keptVia(pi), x.message, x.options); x.held = true;
	});
}
/** pi.sendMessage that sends now, or queues while talk mode is on. A message that waits for a turn is kept until the session has it. */
export const talkVia = (pi: Pick<ExtensionAPI, "sendMessage" | "events">) => (m: Message, o?: Options): void => {
	guard(() => talkSend(keptVia(pi), m, o), pi);
};
