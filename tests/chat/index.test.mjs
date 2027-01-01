// @area chat @speed pr
// @passes-on-base 2027-01-02: the case that needs phi moved to tests/core/joins-with-phi.test.mjs; the rest is as it was
// brook 11-04: a message from another session was a one-line cut-off label. It is a card like a tool call:
// collapsed = sender + first line, expanded = the full text. Same on the Mac (Pi's box) and the phone (details.tool).
import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { visibleWidth } from "@earendil-works/pi-tui";
const j = createJiti(import.meta.url);
const { default: registerChat, format } = await j.import("../../plugins/chat/index.ts");
const theme = { fg: (_c, s) => s, bg: (_c, s) => `[bg]${s}`, bold: s => s };
const note = { id: "55a46519", from: "for-you", at: 0, text: "brook OK'd: retire Kestrel dev on 3300.\nThen point the pin at 3301 and tell news-infra.\nThird line." };

test("Mac: a session message renders as one Pi box: sender, the whole message, the reply line only expanded", async () => {
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme?.("dark");
	const renderers = new Map();
	registerChat({ events: { on() {}, emit() {} }, on() {}, registerTool() {}, registerMessageRenderer: (k, f) => renderers.set(k, f), sendMessage() {}, getSessionName: () => "phi-ui" });
	const r = renderers.get("phi-chat");
	const msg = { details: note, content: format(note) };
	const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, "");
	const shut = strip(r(msg, { expanded: false }, theme).render(80).join("\n"));
	assert.match(shut, /\[bg\]/, "a box with a background");
	assert.match(shut, /for-you/); assert.doesNotMatch(shut, /thread/, "no thread ids (brook 11-10)");
	assert.match(shut, /brook OK'd: retire Kestrel dev on 3300\.[\s\S]*Then point the pin at 3301[\s\S]*Third line/, "the whole message");
	assert.doesNotMatch(shut, /reply: chat send|\[chat from/, "no boilerplate collapsed");
	const open = strip(r(msg, { expanded: true }, theme).render(80).join("\n"));
	assert.match(open, /\(reply: chat send to="for-you"\)/);
	for (const w of [20, 40, 120]) for (const l of r(msg, { expanded: true }, theme).render(w)) assert.ok(visibleWidth(l.replaceAll("[bg]", "")) <= w, `fits ${w}`);
});
