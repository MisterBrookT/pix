// @area 4u @speed pr
// @passes-on-base moved from phi's hub and page to the stand-in (tests/stand-in); what it checks of pix is the same
// A card's answer that waits in the message box, sent with Enter: the box is empty again, and a send that fails gives the text
// back. Both times the box gets one "input" event, as from a key: by it the page sizes the box, shows the send button and keeps
// the draft (phi's own tests: flow-composer-steady, flow-draft-persist). pix calls no page function for it.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newPage, useBrowser } from "../helpers/browser.mjs";
import { forYouHub } from "../../plugins/foryou/hub.ts";
import { startHost } from "../stand-in/host.mjs";

useBrowser();
for (const [layout, viewport] of [["iPhone", { width: 402, height: 874 }], ["iPad", { width: 1180, height: 820 }]]) test(`a card's answer sent from the message box (${layout})`, async t => {
	const d = mkdtempSync(join(tmpdir(), "fy-answer-")), hub = await startHost({ plugins: [forYouHub({ dir: d, start: async () => {} })], sessions: [{ id: "s1", name: "one", cwd: d, busy: false }] });
	t.after(() => hub.close());
	const page = await newPage(t, { viewport, hasTouch: true }), errors = []; page.on("pageerror", e => errors.push(e.message));
	await page.addInitScript(() => { localStorage.standInActive = "s1"; });
	await page.goto(hub.url); await page.waitForFunction(() => current?.id === "s1");
	await page.evaluate(() => { window.heard = []; document.getElementById("input").addEventListener("input", e => heard.push(e.target.value)); });
	const pick = fails => page.evaluate(f => { window.went = 0; fyPrefill("Do it", "a long title ".repeat(30), async () => { window.went++; if (f) throw new Error("no line"); }); heard.length = 0; }, fails);
	const text = `↳ Do it: ${"a long title ".repeat(30).trim()}`;

	await pick(false); assert.equal(await page.inputValue("#input"), text);
	await page.press("#input", "Enter"); await page.waitForFunction(() => window.went === 1);
	assert.equal(await page.inputValue("#input"), ""); assert.deepEqual(await page.evaluate(() => heard), [""], "the page hears that the box is empty");

	await pick(true); await page.press("#input", "Enter");
	await page.waitForFunction(() => window.went === 1 && document.getElementById("input").value);
	assert.equal(await page.inputValue("#input"), text, "a failed send gives the text back"); assert.deepEqual(await page.evaluate(() => heard), ["", text], "and the page hears it, so it keeps the draft");
	assert.equal(await page.textContent("#composerStatus"), "no line"); assert.deepEqual(errors, []);
});
