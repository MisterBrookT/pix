// @area board @speed pr @both
// @passes-on-base the new case checks what works today: a drawing through phi's hub, which the both-together check lost in #240
// @passes-on-base the cases that need only the board moved to flow-board.test.mjs (2027-01-02); the ones left here did not change
// The Canvas in phi's page, through phi's hub: a drawing is saved, comes back after a reload and reaches another device; it fills
// the inspector at iPhone 402, iPad 1180 and Mac 1440, and phi's edge drag sets its width.
import "../helpers/hermetic.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { newPage, useBrowser } from "../helpers/browser.mjs";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "bd-")));
process.env.PHI_HOME = dir; process.env.STATE_EVENTS = join(dir, "events");
const { startRemoteHub } = await import("../../plugins/remote/hub/remote-hub.ts");
const { inspectorHub } = await import("../../plugins/remote/hub/inspector-routes.ts");
const { boardHub } = await import("../../plugins/board/hub.ts");
const token = "b".repeat(32), headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
useBrowser();
let hub, base, beat;
const send = id => fetch(`${base}/agent/${id}`, { method: "PUT", headers, body: JSON.stringify({ name: id, named: true, cwd: dir, busy: false, messages: [{ id: "1", role: "user", text: `chat of ${id}` }] }) });
const tabs = list => { mkdirSync(join(dir, "config"), { recursive: true }); writeFileSync(join(dir, "config/inspector.json"), JSON.stringify({ tabs: list })); };
const INFO = { name: "Info", icon: "info", sections: ["info"] }, CANVAS = { name: "Canvas", icon: "doc", sections: ["canvas"] };
const VIEWS = { iphone: { width: 402, height: 874 }, ipad: { width: 1180, height: 820 }, mac: { width: 1440, height: 900 } };

test.before(async () => {
	hub = await startRemoteHub({ token, port: 0, transports: [], home: dir, phiHome: dir, plugins: [inspectorHub(), boardHub()] }); base = `http://127.0.0.1:${hub.port}`;
	const all = () => Promise.all(Object.keys(VIEWS).map(send)); await all(); beat = setInterval(() => void all().catch(() => {}), 2000);
});
test.after(async () => { clearInterval(beat); await hub.close(); });

async function open(t, session, view = "ipad") {
	const page = await newPage(t, { viewport: VIEWS[view], hasTouch: view !== "mac" }), errors = [], asked = [];
	page.on("pageerror", e => errors.push(e.message)); page.on("request", r => { if (/\/api\/board/.test(r.url())) asked.push(r.url()); });
	await page.addInitScript(s => { localStorage.phiRemoteSession = s; }, session);
	await page.goto(`${base}/#token=${token}`);
	await page.waitForFunction(s => typeof current !== "undefined" && current?.id === s, session);
	return { page, errors, asked };
}
const show = async page => {
	await page.waitForFunction(() => !!inspTabOf("canvas")); await page.evaluate(() => inspGo({ type: "open", tab: inspTabOf("canvas") }));
	await page.waitForFunction(() => board?.ready);
	await page.waitForTimeout(300); // the inspector slides in
};
for (const view of Object.keys(VIEWS)) test(`${view}: the Canvas fills phi's inspector and its tool bar fits`, async t => {
	await tabs([INFO, CANVAS]);
	const { page, errors } = await open(t, view, view); await show(page);
	const box = await page.locator("#inspCanvas canvas").boundingBox();
	assert.ok(box.width >= Math.min(380, VIEWS[view].width - 40) && box.height > 500, `it fills the inspector: ${box.width}x${box.height}`);
	const bar = await page.locator(".board-bar").boundingBox(); assert.ok(bar.x >= box.x && bar.x + bar.width <= box.x + box.width + 1, "the tool bar fits");
	if (process.env.BOARD_SHOTS) await page.screenshot({ path: join(process.env.BOARD_SHOTS, `canvas-${VIEWS[view].width}.png`) });
	assert.deepEqual(errors, []);
});

// @both guards drawings: phi's hub and its event stream must carry them.
test("a stroke goes through phi's hub to the disk and to another device, and a reload brings it back", async t => {
	await tabs([INFO, CANVAS]);
	const a = await open(t, "ipad"), b = await open(t, "ipad", "mac"); await show(a.page); await show(b.page);
	const box = await a.page.locator("#inspCanvas canvas").boundingBox(), count = page => page.evaluate(() => board?.strokes.length);
	await a.page.mouse.move(box.x + 60, box.y + 200); await a.page.mouse.down(); await a.page.mouse.move(box.x + 200, box.y + 220, { steps: 8 }); await a.page.mouse.up();
	assert.equal(await count(a.page), 1); await b.page.waitForFunction(() => board.strokes.length === 1);
	const file = join(dir, "boards/session-ipad.json"), png = file.replace(/json$/, "png");
	for (const end = Date.now() + 8000; Date.now() < end && !existsSync(png);) await new Promise(r => setTimeout(r, 50));
	assert.equal(JSON.parse(readFileSync(file, "utf8")).strokes.length, 1, "on disk"); assert.ok(existsSync(png), "with its picture");
	await a.page.reload(); await a.page.waitForFunction(() => typeof current !== "undefined" && current?.id === "ipad"); await show(a.page);
	assert.equal(await count(a.page), 1, "after a reload"); assert.deepEqual([...a.errors, ...b.errors], []);
});

// 12-28: the board set its own width, so the inspector's edge could not be dragged. phi keeps the Canvas's width (--canvas-w, phi #464).
test("mac: the inspector's edge drags the Canvas wider and narrower, the board fills it, and a reload keeps the width", async t => {
	await tabs([INFO, CANVAS]); const { page } = await open(t, "mac", "mac"), W = VIEWS.mac.width; await show(page);
	const width = async () => Math.round((await page.locator("#inspector").boundingBox()).width);
	for (const want of [440, 640]) {
		const from = await width(); await page.mouse.move(W - from, 300); await page.mouse.down(); await page.mouse.move(W - want, 300, { steps: 4 }); await page.mouse.up();
		await page.waitForFunction(w => Math.abs(document.querySelector("#inspector").offsetWidth - w) <= 3, want, { timeout: 3000 });
		const room = await page.evaluate(() => document.querySelector("#inspector").clientWidth - document.querySelector("#inspCanvas canvas").clientWidth); assert.ok(room >= 0 && room < 40, `the board fills it: ${room} px left`);
	}
	await page.reload(); await page.waitForFunction(() => typeof current !== "undefined" && current?.id === "mac"); await show(page);
	assert.ok(Math.abs(await width() - 640) <= 3, `a reload keeps it: ${await width()}`);
});
