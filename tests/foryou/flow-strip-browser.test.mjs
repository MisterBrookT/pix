// @area 4u @speed pr
// @passes-on-base the fold and full-list cases moved to flow-strip-fold.test.mjs; the cases left here did not change
// @passes-on-base setup only: an unused empty inbox.jsonl is no longer written (old-file migration deleted)
// 4u strip on the phone page (brook 11-27, test audit step 5: merged from four browser files; flow-flat-strip.test.mjs is the deploy-set smoke, one browser per file).
// from flow-strip-grow:
// brook 11-02 (iPad, 4u chat): with the card strip showing, a several-line draft hid the end of the last reply.
// from flow-live-strip-later:
// The fold and the full list are in flow-strip-fold.test.mjs, which needs no phi.
import { openInspector } from "../helpers/inspector.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { useBrowser } from "../helpers/browser.mjs";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRemoteHub } from "../../plugins/remote/hub/remote-hub.ts";
import { forYouHub } from "../../plugins/foryou/hub.ts";
import { addItem } from "../../plugins/foryou/items.ts";
import { forYouStrip } from "../../plugins/foryou/for-you-list.ts";
import { addLive } from "../helpers/fy-live.mjs";

const browser = useBrowser();

{ // flow-strip-grow
const lastBottom = () => { const w = document.createTreeWalker(document.getElementById("messages"), 4); let n; while ((n = w.nextNode())) if (n.data.includes("LASTLINE")) { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().bottom; } return -1; };
const stackTop = () => Math.min(...["#liveStrip", "#phoneWaits", "#input", "#form"].map(s => document.querySelector(s)).filter(e => e && e.closest("#form") /* brook 11-26: the strip may sit in the inspector */ && e.getBoundingClientRect().height > 0).map(e => e.getBoundingClientRect().top));

for (const [layout, viewport] of [["iPad", { width: 1180, height: 820 }], ["iPad 820", { width: 820, height: 1180 }]]) {
  test(`4u chat (${layout}): with the card strip, a 4-line draft keeps the last line of the last reply visible`, async t => {
    const d = mkdtempSync(join(tmpdir(), "fy-grow-")), token = "grow-token-1234567890abcdef";
    addItem({ text: "WISE: missed Day 1 talk, email organizers", source: "Feishu: WISE" }, d, undefined, { kind: "direct-prompt" });
    const hub = await startRemoteHub({ token, port: 0, home: d, plugins: [forYouHub({ dir: d, start: async () => {} })] });
    t.after(() => hub.close());
    const messages = Array.from({ length: 30 }, (_, i) => ({ id: "m" + i, role: i % 2 ? "assistant" : "user", text: `msg ${i} ` + "word ".repeat(60) }));
    messages.push({ id: "last", role: "assistant", text: "Summary:\n\n- one\n- two\n- LASTLINE" });
    await fetch(`http://127.0.0.1:${hub.port}/agent/phi-foryou`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ name: "4u", named: true, cwd: d, busy: false, messages, footer: { waits: "news-running: Kestrel docs" } }) });
    const page = await browser.newPage({ viewport, hasTouch: true });
    await page.addInitScript(() => { localStorage.phiWs = JSON.stringify({ insp: true }); /* brook 11-26: these rows live in the inspector now */ localStorage.phiRemoteSession = "phi-foryou"; localStorage.phiFyView = "chat"; });
    await page.goto(`http://127.0.0.1:${hub.port}/#token=${token}`); await openInspector(page);
    await page.locator("#liveStrip [data-strip-card]").waitFor({ timeout: 12000 });
    // Below 1000 px the inspector is an overlay over the chat: brook closes it to type (the card was seen in it above).
    await page.evaluate(() => { if (inspOverlay()) ws.toggleInspector(false); });
    await page.getByText("LASTLINE").waitFor(); await page.waitForTimeout(400);
    await page.click("#input");
    // iPad: a finger on the chat a moment ago (the touch may end without touchend).
    await page.evaluate(() => { const c = document.getElementById("chat"); c.dispatchEvent(new Event("touchstart")); c.dispatchEvent(new Event("touchmove")); c.dispatchEvent(new Event("touchend")); });
    // The stray touch turned following off while the reader is still at the very end (seen on the iPad).
    await page.evaluate(() => { setFollow(false); const c = document.getElementById("chat"); c.scrollTop = c.scrollHeight; });
    // The strip comes and goes while typing (busy hides it, a new card brings it back).
    await page.evaluate(() => { const s = document.getElementById("liveStrip"); s.hidden = true; });
    for (let i = 0; i < 4; i++) { await page.keyboard.type(`line ${i} of the draft`); if (i < 3) await page.keyboard.press("Shift+Enter"); await page.waitForTimeout(120); }
    await page.evaluate(() => { const s = document.getElementById("liveStrip"); s.hidden = false; s.insertAdjacentHTML("beforeend", s.innerHTML); });
    await page.waitForTimeout(500);
    const [b, top] = await page.evaluate(([f, g]) => [eval(f)(), eval(g)()], [lastBottom.toString(), stackTop.toString()]);
    assert.ok(b > 0 && b <= top + 1, `last line bottom ${b} must be above the bottom stack ${top}`);
    await page.screenshot({ path: `.shots/fy-grow-${viewport.width}.png` });
  });
}
}

{ // flow-live-strip-later
const dir = () => { const d = mkdtempSync(join(tmpdir(), "fy-later-")); mkdirSync(join(d, "memory")); return d; };

for (const [layout, viewport] of [["iPhone", { width: 402, height: 874 }], ["iPad", { width: 1180, height: 820 }], ["monitor", { width: 1920, height: 1080 }]]) {
  test(`phone (${layout}): the scroll-to-latest ↓ never covers the live strip ×`, async (t) => {
    const d = dir();
    addLive(d, { source: "吴燕", sourceKey: "feishu:task", why: "Oak Yang assigns Kestrel skill task" });
    const token = "x".repeat(32);
    const hub = await startRemoteHub({ token, port: 0, home: d, plugins: [forYouHub({ dir: d })] });
    t.after(() => hub.close());
    const base = `http://127.0.0.1:${hub.port}`, h = { authorization: `Bearer ${token}` };
    const messages = Array.from({ length: 60 }, (_, i) => ({ id: "m" + i, role: i % 2 ? "assistant" : "user", text: "line " + i + " ".repeat(3) + "words ".repeat(30) }));
    await fetch(`${base}/agent/phi-foryou`, { method: "PUT", headers: h, body: JSON.stringify({ name: "4u", named: true, cwd: d, busy: false, messages }) });
    const page = await browser.newPage({ viewport, hasTouch: layout !== "monitor" });
    await page.addInitScript(() => { localStorage.phiWs = JSON.stringify({ insp: true }); /* brook 11-26: these rows live in the inspector now */ localStorage.phiRemoteSession = "phi-foryou"; localStorage.phiFyView = "chat"; });
    await page.goto(`${base}/#token=${token}`); await openInspector(page);
    page.setDefaultTimeout(8000);
    await page.locator("#liveStrip .lv").waitFor();
    await page.evaluate(() => { const c = document.getElementById("chat"); c.scrollTop = 0; setFollow(false); });
    await page.waitForTimeout(200);
    await page.evaluate(() => setFollow(false));
    const x = await page.locator('#liveStrip [aria-label="Close"]').boundingBox(), s = await page.locator("#liveStrip").boundingBox(), b = await page.locator("#toBottom").boundingBox();
    /* brook 11-26: the strip is in the inspector now; ↓ must not cover its × (no overlap). */assert.ok(b.x + b.width <= s.x + 1 || b.y >= s.y + s.height - 1 || b.y + b.height <= s.y + 1, `↓ does not cover the strip (↓ bottom ${b.y + b.height}, strip top ${s.y}, × at ${x.y})`);
    await page.screenshot({ path: `.shots/live-x-${layout}.png` });
    const closed = page.waitForResponse(r => r.url().includes("/api/foryou/live/") && r.request().method() === "POST");
    await page.locator('#liveStrip [aria-label="Close"]').click();
    await closed;
    // The Mac's 4u session re-sends its snapshot with the core-built foryou screen part (now empty) after the change.
    await fetch(`${base}/agent/phi-foryou`, { method: "PUT", headers: h, body: JSON.stringify({ name: "4u", named: true, cwd: d, busy: false, messages, screen: [{ kind: "foryou", foryou: forYouStrip(d) }] }) });
    await page.waitForFunction(() => document.getElementById("liveStrip").hidden);
  });
}
}

{ // brook 2026-12-08: "the inspector is open by default on wide screens (iPad and monitor). On a first visit, or with no saved choice, it shows. iPhone is unchanged."
for (const [layout, viewport, open] of [["iPad", { width: 1180, height: 820 }, true], ["monitor", { width: 1920, height: 1080 }, true], ["iPhone", { width: 402, height: 874 }, false]]) {
	test(`inspector default (${layout}, fresh storage): ${open ? "open" : "hidden"}`, async t => {
		const d = mkdtempSync(join(tmpdir(), "insp-def-")), token = "i".repeat(32);
		const hub = await startRemoteHub({ token, port: 0, home: d, plugins: [] });
		t.after(() => hub.close());
		await fetch(`http://127.0.0.1:${hub.port}/agent/s1`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ name: "s1", named: true, cwd: d, busy: false, messages: [{ id: "m", role: "assistant", text: "Hi" }] }) });
		const page = await browser.newPage({ viewport, hasTouch: layout !== "monitor" });
		await page.addInitScript(() => { localStorage.phiRemoteSession = "s1"; });
		await page.goto(`http://127.0.0.1:${hub.port}/#token=${token}`);
		await page.waitForTimeout(800);
		const shown = await page.evaluate(() => { const a = document.getElementById("inspector"); if (!a || a.hidden) return false; const r = a.getBoundingClientRect(); return r.width > 0 && r.left < innerWidth - 10; });
		assert.equal(shown, open);
	});
}
}
