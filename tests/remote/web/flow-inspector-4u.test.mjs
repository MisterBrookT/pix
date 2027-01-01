// @area ui-phone @speed pr
// @passes-on-base the counts-line case checks what works today: it replaces 4u's part of flow-workspace-4u, which phi's own test covers otherwise
// @passes-on-base moved from phi's hub and page to the stand-in (tests/stand-in); what it checks of pix is the same
// brook 2026-12-08: "4u items don't show in the inspector." The strip drew only in the 4u session and only from that session's
// screen, which the live hub often leaves empty. "Fix the cause so the open 4u items are visible in the inspector in every
// session. Tap an item to act, as in the strip. Test it on iPad and iPhone."
// brook 2026-12-13: the inspector showed a small header '4u' and right under it a fold button '4u 27 ⌄', 4u twice. Rule: on a
// wide screen with a fine pointer the section has one header, its own h2: no fold button, no count, never folded, every row
// shown (even after a fold tap on another device). Phone widths keep the fold, and it stays on that device (brook 11-20).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { newPage, useBrowser } from "../../helpers/browser.mjs";
import { forYouHub } from "../../../plugins/foryou/hub.ts";
import { addItem } from "../../../plugins/foryou/items.ts";
import { startHost } from "../../stand-in/host.mjs";

useBrowser();
const LAYOUTS = { iphone: { width: 402, height: 874 }, ipad: { width: 1180, height: 820 }, monitor: { width: 1920, height: 1080 } };

/** No session sends a 4u screen row, like the live hub: the rows come from 4u's own list. */
async function setup(t, vp, storage = {}) {
	const dir = mkdtempSync(join(tmpdir(), "fy-insp-")), errors = [], posts = [];
	const items = ["Parker: confirm the Thursday demo", "WISE talk: waiting on host", "Weekly review"].map(text => addItem({ text, source: "Feishu" }, dir, undefined, { kind: "direct-prompt" }));
	const hub = await startHost({ plugins: [forYouHub({ dir, start: async () => {} })], sessions: [{ id: "work", name: "work", cwd: dir, busy: false }, { id: "phi-foryou", name: "4u", cwd: dir, busy: false }] });
	t.after(() => hub.close());
	const page = await newPage(t, { viewport: LAYOUTS[vp], hasTouch: vp !== "monitor" });
	page.on("pageerror", e => errors.push(e.message)); page.on("request", r => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
	await page.addInitScript(s => { localStorage.standInActive = "work"; Object.assign(localStorage, s); }, storage);
	await page.goto(hub.url); await page.waitForFunction(() => current?.id === "work");
	const show = async id => { await page.evaluate(i => { open(i); inspGo({ type: "open", tab: inspTabOf("foryou") }); }, id); await page.locator("#inspFy [data-row]").first().waitFor(); };
	return { page, items, errors, posts, show };
}

for (const vp of ["iphone", "ipad"]) test(`4u in the inspector (${vp}): every session lists the open items; a tap puts one in the box; x dismisses; the fold stays here`, async t => {
	const { page, items, errors, posts, show } = await setup(t, vp, { phiStripFold: "0" });
	for (const id of ["phi-foryou", "work"]) {
		await show(id);
		const text = await page.locator("#inspFy").textContent();
		for (const i of items) assert.ok(text.includes(i.text), `${id}: ${i.text}`);
	}
	await page.locator(`#inspFy [data-strip-card="${items[1].id}"] p`).click();
	assert.ok((await page.inputValue("#input")).includes(items[1].text), "a tap puts the item in the message box");
	await show("work");
	const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith(`/api/foryou/${items[1].id}/dismiss`));
	await page.locator(`#liveStrip [data-strip-card="${items[1].id}"] [data-x]`).click(); await sent;
	assert.equal(await page.locator(`#liveStrip [data-strip-card="${items[1].id}"]`).count(), 0, "x takes the row off at once");
	const fold = page.locator("#liveStrip [data-lv-fold]"), before = posts.length;
	assert.equal(await fold.getAttribute("aria-expanded"), "true");
	await fold.click(); await page.waitForFunction(() => !document.querySelector("#liveStrip [data-row]"));
	assert.equal(await page.evaluate(() => localStorage.phiStripFold), "1", "kept on this device");
	assert.equal(posts.length, before, "and sent nowhere"); assert.deepEqual(errors, []);
});

test("4u in the inspector (monitor 1920): one header, no fold, no count, every row", async t => {
	const { page, items, errors, show } = await setup(t, "monitor", { phiStripFold: "1" });
	await show("work");
	const r = await page.evaluate(() => { const s = document.getElementById("inspFy"); return { h2: [...s.querySelectorAll("h2")].map(h => h.textContent.trim()), fold: s.querySelectorAll("[data-lv-fold], .lv-fold").length, rows: s.querySelectorAll("[data-row]").length, text: s.textContent }; });
	assert.deepEqual(r.h2, ["4u"], "one header"); assert.equal(r.fold, 0, "no fold button"); assert.equal(r.rows, items.length, "every row");
	assert.doesNotMatch(r.text.replace(/^\s*4u/, ""), /^\s*4u \d/, "no count under the header"); assert.deepEqual(errors, []);
});

// brook 12-03: "The 4u count shows in that strip in every session." phi's page draws the line (its flow-workspace.test.mjs); 4u gives
// one part: the section a tap opens, and the count.
test("4u gives the counts line one part in every session, and none when nothing is open", async t => {
	const { page, items, errors, show } = await setup(t, "iphone");
	const parts = () => page.evaluate(() => hooks.run("stripParts", current));
	for (const id of ["phi-foryou", "work"]) { await show(id); assert.deepEqual(await parts(), [["foryou", "4u 3"]], id); }
	assert.ok(await page.evaluate(() => inspTabOf("foryou")), "the section it names exists");
	for (const i of items) { await page.locator(`#liveStrip [data-strip-card="${i.id}"] [data-x]`).click(); await page.waitForFunction(id => !document.querySelector(`#liveStrip [data-strip-card="${id}"]`), i.id); }
	await page.waitForFunction(() => hooks.run("stripParts", current)?.length === 0, null, { timeout: 5000 });
	assert.deepEqual(errors, []);
});
