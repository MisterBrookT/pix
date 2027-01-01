// @area health @speed commit
// @passes-on-base 2027-01-02: health's own half without phi; that phi's list and page agree with it is in core/joins-with-phi
// brook 11-10 00:1x: "messages only brook sees (rest guard, health, plugin notices; never in any agent's context)
// need their own clear style on Mac, iPad and iPhone: e.g. a small 'only you' tag plus a distinct muted color".
import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import { mkdtempSync } from "node:fs";
delete process.env.PI_SUBAGENT_CHILD;
process.env.PHI_HOME = mkdtempSync("/tmp/onlyyou-home-");
const jiti = createJiti(import.meta.url);
const { default: health } = await jiti.import("../../plugins/health/index.ts");

const boot = () => {
	const h = {}, renderers = {};
	const pi = { events: createEventBus(), on: (e, f) => (h[e] = f), sendMessage() {}, getSessionName: () => "s", registerMessageRenderer: (t, r) => (renderers[t] = r) };
	health(pi, { now: () => new Date(2026, 10, 9, 12), config: () => ({ evening: ["18:00", "07:00"] }), log() {} });
	return { h, renderers };
};

test("a health message is dropped from the model request; a message for the agent stays", () => {
	const { h } = boot();
	const messages = [{ role: "user", content: "hi" }, { role: "custom", customType: "phi-health", content: "secret", display: true }, { role: "custom", customType: "phi-chat", content: "agent sees" }];
	assert.deepEqual(h.context({ messages }).messages.map(m => m.customType ?? m.role), ["user", "phi-chat"]);
});

test("Mac TUI render of a phi-health message carries the 'only you' tag", () => {
	const { renderers } = boot();
	assert.equal(typeof renderers["phi-health"], "function");
	const theme = { fg: (_c, s) => s, bg: (_c, s) => s, italic: s => s, bold: s => s };
	const lines = renderers["phi-health"]({ customType: "phi-health", content: "evening: wrap up", display: true }, { expanded: false }, theme).render(80).join("\n");
	assert.match(lines, /only you/);
	assert.match(lines, /evening: wrap up/);
});
