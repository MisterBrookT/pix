// @area board @speed pr
// @passes-on-base moved from phi's hub and page to the stand-in (tests/stand-in); what it checks of pix is the same
// The Canvas section. brook 2026-12-12: "perfect-freehand on a plain canvas; Apple Pencil pressure via pointer events, and mouse
// or finger; pen and eraser, 3 colors, undo/redo, clear; pan and zoom ... strokes JSON plus a PNG ... syncs between devices".
// Rule: off, with no request and no board in the page, until an inspector tab lists it and that tab is open; one drawing per
// session; a drawing that did not load cannot be drawn on, so it is never saved over.
// How it fits phi's inspector is in flow-board-in-phi.test.mjs.
import "../helpers/hermetic.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { newPage, useBrowser } from "../helpers/browser.mjs";
import { startHost } from "../stand-in/host.mjs";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "bd-")));
process.env.PHI_HOME = dir;
const { boardHub, boardsDir } = await import("../../plugins/board/hub.ts");
useBrowser();
const INFO = { name: "Info", sections: ["info"] }, CANVAS = { name: "Canvas", sections: ["canvas"] };
const VIEWS = { iphone: { width: 402, height: 874 }, ipad: { width: 1180, height: 820 }, mac: { width: 1440, height: 900 } };
const inBoards = name => join(boardsDir(), name);
const saved = id => { const f = inBoards(`session-${id}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).strokes : []; };
const until = async (f, what) => { for (const end = Date.now() + 8000; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (await f()) return; assert.fail(`timed out: ${what}`); };
let hub;
test.before(async () => { hub = await startHost({ plugins: [boardHub()], sessions: ["one", "two", "cross", "three", "four", "five", "six", "iphone", "ipad", "mac"].map(id => ({ id, name: id, cwd: dir, busy: false })) }); });
test.after(() => hub.close());

/** A page on `session`, its inspector as wide as phi makes it for the Canvas. */
async function open(t, session, view = "ipad", tabs = [INFO, CANVAS]) {
	const page = await newPage(t, { viewport: VIEWS[view], hasTouch: view !== "mac" }), errors = [], asked = [];
	page.on("pageerror", e => errors.push(e.message)); page.on("request", r => { if (/\/api\/board/.test(r.url())) asked.push(r.url()); });
	await page.addInitScript(s => { localStorage.standInActive = s; window.EventSource = class extends EventSource { constructor(url) { super(url); window.stream = this; } }; }, session);
	const load = async list => {
		await page.addStyleTag({ content: "#inspector{width:auto}@media(min-width:1000px){#inspector{width:600px}}body.insp-canvas .board-box{height:600px}" });
		await page.waitForFunction(s => current?.id === s, session); await page.evaluate(l => inspApply(l), list);
	};
	await page.goto(hub.url); await load(tabs);
	return { page, errors, asked, reload: async (list = tabs) => { await page.reload(); await load(list); } };
}
const show = async page => { await page.evaluate(() => inspGo({ type: "open", tab: inspTabOf("canvas") })); await page.waitForFunction(() => board?.ready); };
/** A Pencil stroke as the iPad sends it: pointerType pen, pressure rising from light to hard. */
const pen = (page, [x0, y0], [x1, y1]) => page.evaluate(({ x0, y0, x1, y1 }) => {
	const cv = document.querySelector("#inspCanvas canvas"), r = cv.getBoundingClientRect(), n = 24;
	const ev = (type, i) => cv.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "pen", isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
		clientX: r.left + x0 + (x1 - x0) * i / n, clientY: r.top + y0 + (y1 - y0) * i / n, pressure: type === "pointerup" ? 0 : 0.1 + 0.9 * i / n }));
	ev("pointerdown", 0); for (let i = 1; i <= n; i++) ev("pointermove", i); ev("pointerup", n);
}, { x0, y0, x1, y1 });
const strokes = page => page.evaluate(() => board?.strokes.length ?? -1);
/** Ink width in a column near the light start and near the hard end. */
const ink = (page, x0, x1, y) => page.evaluate(({ x0, x1, y }) => {
	const cv = document.querySelector("#inspCanvas canvas"), k = cv.width / cv.clientWidth, ctx = cv.getContext("2d");
	return [x0, x1].map(x => { const d = ctx.getImageData(Math.round(x * k), Math.round((y - 30) * k), 1, Math.round(60 * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n / k; });
}, { x0, x1, y });

test("off until a tab lists it, and nothing is asked, mounted or kept while its tab is not open", async t => {
	const { page, errors, asked, reload } = await open(t, "one", "ipad", [INFO]);
	await page.evaluate(() => inspGo({ type: "open", tab: "info" }));
	assert.equal(await page.locator("#inspCanvas").isVisible(), false); assert.equal(await page.evaluate(() => board), null);
	await reload([INFO, CANVAS]);
	assert.equal(await page.locator("#inspCanvas canvas").count(), 0); assert.deepEqual(asked, []);
	await show(page); await pen(page, [40, 200], [200, 200]); assert.equal(await strokes(page), 1);
	await page.evaluate(() => inspGo({ type: "tab", tab: "info" }));
	assert.equal(await page.evaluate(() => board), null); assert.equal(await page.locator("#inspCanvas canvas").count(), 0);
	await until(() => existsSync(inBoards("session-one.png")), "closing saves the picture");
	assert.deepEqual(errors, []);
});

for (const view of Object.keys(VIEWS)) test(`${view}: Pencil pressure, mouse, undo, redo; a reload brings the drawing back; its path goes into the message`, async t => {
	const { page, errors, reload } = await open(t, view, view); await show(page);
	const box = await page.locator("#inspCanvas canvas").boundingBox();
	await pen(page, [40, 200], [300, 200]);
	const [light, hard] = await ink(page, 60, 280, 200); assert.ok(hard > light * 1.6, `the hard end is wider: ${light}, ${hard}`);
	await page.locator('[data-color="1"]').click();
	await page.mouse.move(box.x + 60, box.y + 320); await page.mouse.down(); await page.mouse.move(box.x + 160, box.y + 340, { steps: 8 }); await page.mouse.up();
	assert.equal(await strokes(page), 2);
	await page.locator('[data-act="undo"]').click(); assert.equal(await strokes(page), 1);
	await page.locator('[data-act="redo"]').click(); assert.equal(await strokes(page), 2);
	await until(() => saved(view).length === 2 && existsSync(inBoards(`session-${view}.png`)), "saved");
	assert.equal(saved(view)[1].color, "#e5484d");
	await page.locator('[data-act="send"]').click();
	await page.waitForFunction(p => document.getElementById("input").value.includes(p), inBoards(`session-${view}.png`));
	await reload(); await show(page); assert.equal(await strokes(page), 2);
	assert.deepEqual(errors, []);
});

test("another device sees a stroke at once; each session has its own drawing", async t => {
	const a = await open(t, "two"), b = await open(t, "two", "mac"); await show(a.page); await show(b.page);
	await pen(a.page, [50, 200], [200, 220]); await b.page.waitForFunction(() => board.strokes.length === 1);
	await a.page.evaluate(() => open("three"));
	await a.page.waitForFunction(() => board?.ready && board.name === "session-three"); assert.equal(await strokes(a.page), 0);
	assert.deepEqual([...a.errors, ...b.errors], []);
});

/** The page loses its event stream, and gets a new one, as phi's page does after an app switch. */
const away = page => page.evaluate(() => { stream.close(); }), back = page => page.evaluate(() => { hooks.run("stream", new EventSource(stream.url)); });
const drawn = async (session, n, what) => { await until(() => saved(session).length === n, what); await new Promise(r => setTimeout(r, 1200)); assert.equal(saved(session).length, n, `${what}, also after the next save`); };

test("a page that was away reads the board before it saves: both devices' strokes stay, also after undo", async t => {
	const a = await open(t, "five"), b = await open(t, "five", "mac"); await show(a.page); await show(b.page);
	await away(a.page); await pen(b.page, [50, 100], [200, 100]); await until(() => saved("five").length === 1, "B's stroke"); assert.equal(await strokes(a.page), 0, "A missed it");
	await back(a.page); await pen(a.page, [50, 300], [200, 300]); // at once: the read may still be on its way
	await drawn("five", 2, "both strokes"); await a.page.waitForFunction(() => board.strokes.length === 2); await b.page.waitForFunction(() => board.strokes.length === 2);
	await a.page.locator('[data-act="undo"]').click(); await drawn("five", 1, "undo takes only A's own"); assert.equal(await b.page.evaluate(() => board.strokes[0].pts[0][1] < 200), true);
	// The other way back: the page was only hidden, its stream silent.
	await away(a.page); await pen(b.page, [50, 150], [200, 150]); await until(() => saved("five").length === 2, "B's second");
	await a.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await a.page.waitForFunction(() => board.strokes.length === 2);
	assert.deepEqual([...a.errors, ...b.errors], []);
});

// 2027-01-02: each page saves its whole list a moment after a stroke and the last one won, so a save on its way while another
// page drew took that page's stroke off the disk and off its screen.
test("a save that crosses another device's stroke keeps it, on disk, on both screens and in the picture; undo still takes off", async t => {
	const a = await open(t, "cross"), b = await open(t, "cross", "mac"); await show(a.page); await show(b.page);
	let go, left; const held = new Promise(r => { go = r; }), seen = new Promise(r => { left = r; }), pictures = []; let first = true;
	b.page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/session-cross")) pictures.push(r.postDataJSON().strokes.length); });
	await b.page.route("**/api/board/session-cross", async r => { if (r.request().method() === "POST" && first) { first = false; left(); await held; } await r.continue(); });
	await pen(b.page, [50, 100], [200, 100]); await seen; // B's list of one stroke is on its way
	await pen(a.page, [50, 300], [200, 300]); await until(() => saved("cross").length === 2, "both on disk"); await a.page.waitForTimeout(1000); // A's own save too
	go(); await until(() => pictures.length === 2, "B saves again"); await drawn("cross", 2, "both strokes");
	assert.deepEqual([await strokes(a.page), await strokes(b.page), pictures[1]], [2, 2, 2]);
	await b.page.locator('[data-act="undo"]').click(); await drawn("cross", 1, "undo takes B's own"); await a.page.waitForFunction(() => board.strokes.length === 1);
	assert.deepEqual([...a.errors, ...b.errors], []);
});

test("a stroke drawn without a network is sent once it is back, next to what the other device drew", async t => {
	const a = await open(t, "six"), b = await open(t, "six", "mac"); await show(a.page); await show(b.page);
	await away(a.page); await a.page.route("**/api/board/**", r => r.abort()); await pen(a.page, [50, 300], [200, 300]);
	await a.page.locator(".board-note", { hasText: "Not saved" }).waitFor(); await pen(b.page, [50, 100], [200, 100]); await until(() => saved("six").length === 1, "B's stroke");
	await a.page.unroute("**/api/board/**"); await back(a.page); await drawn("six", 2, "both strokes"); await a.page.locator(".board-note").waitFor({ state: "hidden" });
	assert.equal(await strokes(a.page), 2);
});

test("a drawing that did not load cannot be drawn on or saved over; a tap loads it", async t => {
	const old = [{ id: "s1", color: "#1d1d1f", size: 6, pen: false, pts: [[10, 10, 0.5], [90, 90, 0.5]] }];
	const { page } = await open(t, "four"); let fail = true;
	writeFileSync(inBoards("session-four.json"), JSON.stringify({ name: "session-four", strokes: [...old, { ...old[0], id: "early" }] }));
	await page.route("**/api/board/session-four", r => fail ? r.fulfill({ status: 500, json: { error: "disk" } }) : r.continue());
	await page.evaluate(() => inspGo({ type: "open", tab: inspTabOf("canvas") }));
	await page.locator(".board-note", { hasText: "did not load" }).waitFor();
	await pen(page, [40, 200], [200, 200]); assert.equal(await strokes(page), 0);
	hub.publish("board", { name: "session-four", add: { ...old[0], id: "early" } }); await page.waitForFunction(() => board.strokes.length === 1); assert.equal(await strokes(page), 1, "a live stroke came before the load");
	for (const act of ["undo", "redo", "clear", "send"]) await page.locator(`[data-act="${act}"]`).click();
	assert.equal(await strokes(page), 1, "no button works yet"); assert.equal(await page.inputValue("#input"), ""); await page.waitForTimeout(1000); assert.equal(saved("four").length, 2);
	fail = false; await page.locator(".board-note").click(); await page.waitForFunction(() => board.ready); assert.deepEqual(await page.evaluate(() => board.strokes.map(s => s.id).sort()), ["early", "s1"]);
	await page.keyboard.press("Meta+z"); assert.equal(await strokes(page), 2, "nothing of this visit to undo");
});
