// @area 4u @speed pr
// A card's answer that waits in the message box, sent with Enter: the box is empty and one line high again, no draft of it
// stays, and a send that fails gives the text back. (The page's own "input" handler does the clearing; pix calls no page function for it.)
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useBrowser } from "../helpers/browser.mjs";
import { startRemoteHub } from "../../plugins/remote/hub/remote-hub.ts";
import { forYouHub } from "../../plugins/foryou/hub.ts";

const browser = useBrowser();
for (const [layout, viewport] of [["iPhone", { width: 402, height: 874 }], ["iPad", { width: 1180, height: 820 }]]) {
  test(`a card's answer sent from the message box (${layout})`, async t => {
    const d = mkdtempSync(join(tmpdir(), "fy-answer-")), token = "answer-token-1234567890ab";
    const hub = await startRemoteHub({ token, port: 0, home: d, plugins: [forYouHub({ dir: d, start: async () => {} })] });
    t.after(() => hub.close());
    await fetch(`http://127.0.0.1:${hub.port}/agent/s1`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ name: "one", named: true, cwd: d, busy: false, messages: [{ id: "m", role: "assistant", text: "READY" }] }) });
    const page = await browser.newPage({ viewport, hasTouch: true });
    t.after(() => page.close());
    await page.addInitScript(() => { localStorage.phiRemoteSession = "s1"; });
    await page.goto(`http://127.0.0.1:${hub.port}/#token=${token}`);
    await page.getByText("READY").waitFor();
    const box = () => page.evaluate(() => ({ text: document.getElementById("input").value, high: document.getElementById("input").offsetHeight, send: !document.getElementById("send").hidden }));
    const empty = await box();
    const pick = fails => page.evaluate(f => { window.went = 0; fyPrefill("Do it", "a long title ".repeat(30), async () => { window.went++; if (f) throw new Error("no line"); }); }, fails);

    await pick(false);
    const full = await box();
    assert.ok(full.high > empty.high && full.text.startsWith("↳ Do it: a long title"), JSON.stringify(full));
    await page.focus("#input"); await page.evaluate(() => document.getElementById("form").requestSubmit());
    await page.waitForFunction(() => window.went === 1);
    assert.deepEqual(await box(), empty, "empty, one line, no send button");
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /a long title/, "no draft stays");

    await pick(true);
    await page.evaluate(() => document.getElementById("form").requestSubmit());
    await page.waitForFunction(() => window.went === 1 && document.getElementById("input").value);
    assert.match((await box()).text, /^↳ Do it: a long title/, "a failed send gives the text back");
    assert.match(await page.evaluate(() => JSON.stringify({ ...localStorage })), /a long title/, "and keeps it as the draft");
  });
}
