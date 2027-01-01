// @area 4u @speed pr
// @passes-on-base 2027-01-02: the × case came from flow-strip-browser.test.mjs, which needed phi's page
// @passes-on-base moved from phi's hub and page to the stand-in (tests/stand-in); what it checks of pix is the same
// The 4u strip's fold on the page, cut from flow-strip-browser.test.mjs (2027-01-02), whose chat half phi tests itself (flow-composer-steady, flow-layout-smoke).
// brook 11-04: the "N waiting" strip took most of the iPhone screen. Its header now folds the rows away.
// brook 2026-11-12: "Phone 4u card is unstable: he taps to open the popup, taps to close, then agent activity (tool runs,
// steps, new events) re-opens it by itself. Rule: the popup opens/closes ONLY on a user tap." Cause: every Mac snapshot
// carries the strip's folded flag as last drawn on the Mac; a snapshot sent before the Mac saw the tap overwrote it.
// brook 12-09: "Inside the inspector, show every 4u item, with no cap and no '+N more' row; it's the full view."
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { newPage, useBrowser } from "../helpers/browser.mjs";
import { addLive } from "../helpers/fy-live.mjs";
import { forYouStrip } from "../../plugins/foryou/for-you-list.ts";
import { forYouHub } from "../../plugins/foryou/hub.ts";
import { readLive } from "../../plugins/foryou/live-strip.ts";
import { startHost } from "../stand-in/host.mjs";

useBrowser();
const LAYOUTS = { iPhone: { width: 402, height: 874 }, iPad: { width: 1180, height: 820 }, monitor: { width: 1920, height: 1080 } };

async function setup(t, layout, count) {
	const dir = mkdtempSync(join(tmpdir(), "fy-fold-")), errors = [], posts = []; mkdirSync(join(dir, "memory"));
	const add = i => addLive(dir, { source: `WeChat: P${i}`, sourceKey: `wechat:p${i}`, why: `P${i} asks thing ${i}` });
	for (let i = 0; i < count; i++) add(i);
	const session = { id: "phi-foryou", name: "4u", named: true, cwd: dir, busy: true };
	const hub = await startHost({ plugins: [forYouHub({ dir })], sessions: [session] });
	t.after(() => hub.close());
	const page = await newPage(t, { viewport: LAYOUTS[layout], hasTouch: layout !== "monitor" });
	page.on("pageerror", e => errors.push(e.message)); page.on("request", r => { if (r.method() === "POST" && r.url().includes("/api/foryou/")) posts.push(r.url()); });
	await page.addInitScript(() => { localStorage.standInActive = "phi-foryou"; localStorage.phiFyView = "chat"; });
	const load = async again => { await (again ? page.reload() : page.goto(hub.url)); await page.waitForFunction(() => current?.id === "phi-foryou"); await page.evaluate(() => inspGo({ type: "open", tab: inspTabOf("foryou") })); };
	/** The Mac's snapshot: its rows now, with the fold it last drew. Returns when the page has it. */
	let n = 0;
	const push = async folded => {
		session.screen = [{ kind: "foryou", foryou: { ...forYouStrip(dir), ...(folded === undefined ? {} : { folded }) } }]; session.step = ++n;
		hub.publish("sessions", hub.sessions); await page.waitForFunction(k => current?.step === k, n);
	};
	await load();
	const strip = page.locator("#liveStrip");
	return { dir, page, errors, posts, add, load, push, strip, rows: strip.locator(".lv"), head: strip.locator("[data-lv-fold]") };
}

for (const layout of ["iPhone", "iPad"]) test(`4u strip (${layout}): the header folds the rows; remembered across a reload; new arrivals stay folded; nothing dropped; keyboard works`, async t => {
	const { dir, page, errors, posts, add, load, push, strip, rows, head } = await setup(t, layout, 8);
	await rows.nth(7).waitFor();
	assert.equal(await head.getAttribute("aria-expanded"), "true");
	const open = (await strip.boundingBox()).height;

	await head.click(); await page.waitForFunction(() => !document.querySelector("#liveStrip .lv"));
	assert.equal(await head.getAttribute("aria-expanded"), "false"); assert.match((await head.textContent()).trim(), /^4u 8/);
	const shut = (await strip.boundingBox()).height;
	assert.ok(shut < 50 && shut < open / 2, `one compact row (${shut}px vs ${open}px)`);
	assert.equal(readLive(dir).length, 8, "folding drops nothing"); assert.deepEqual(posts, [], "brook 11-20: the phone fold is local");

	await load(true); await head.waitFor();
	assert.equal(await head.getAttribute("aria-expanded"), "false", "remembered");
	add("new"); await push();
	assert.match((await head.textContent()).trim(), /^4u 9/); assert.equal(await rows.count(), 0, "a new arrival does not unfold the strip");

	await head.focus(); await page.keyboard.press("Enter"); await push();
	assert.equal(await rows.count(), 9); assert.equal(await head.getAttribute("aria-expanded"), "true");
	assert.deepEqual(errors, []);
});

test("phone 4u strip: closed stays closed and open stays open across the Mac's snapshots", async t => {
	const { page, errors, add, push, rows, head } = await setup(t, "iPhone", 8);
	await push(false); await rows.nth(7).waitFor();
	await head.click(); await page.waitForFunction(() => !document.querySelector("#liveStrip .lv"));
	for (let i = 0; i < 5; i++) { if (i === 2) add("new"); await push(false); assert.equal(await rows.count(), 0, "closed stays closed"); }
	assert.equal(await head.getAttribute("aria-expanded"), "false");
	await head.click(); await rows.first().waitFor();
	for (let i = 0; i < 5; i++) { await push(true); assert.equal(await rows.count(), 9, "open stays open"); }
	assert.deepEqual(errors, []);
});

for (const layout of ["iPad", "monitor"]) test(`inspector 4u (${layout}): 12 items show 12 rows and no '+N more'`, async t => {
	const { page, errors, push, rows } = await setup(t, layout, 12);
	await push(); await rows.nth(11).waitFor(); assert.equal(await rows.count(), 12);
	for (let i = 0; i < 12; i++) { await rows.nth(i).scrollIntoViewIfNeeded(); assert.ok(await rows.nth(i).isVisible(), `row ${i} visible`); }
	assert.equal(await page.locator("#inspFy").getByText(/\+\d+ more/).count(), 0); assert.deepEqual(errors, []);
});

for (const layout of ["iPhone", "iPad", "monitor"]) test(`4u strip (${layout}): × on a live ask takes it off the list at once and in the store; the last one hides the strip, also after the Mac's snapshot`, async t => {
	const { dir, page, errors, posts, push, strip, rows } = await setup(t, layout, 2);
	await rows.nth(1).waitFor();
	for (const left of [1, 0]) {
		const sent = page.waitForResponse(r => r.request().method() === "POST" && r.url().includes("/api/foryou/live/"));
		await rows.first().locator('[aria-label="Close"]').click(); assert.equal((await sent).status(), 200);
		await page.waitForFunction(n => document.querySelectorAll("#liveStrip .lv").length === n, left); assert.equal(readLive(dir).length, left);
	}
	await push(); await strip.waitFor({ state: "hidden" }); assert.equal(posts.length, 2); assert.deepEqual(errors, []);
});
