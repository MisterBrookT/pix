// @area health @speed pr
// brook 2027-01-01 (yes to the Health plan): the Health page has two parts: What happened (when, what, why, whom it went to, fixed or
// open) and The rules (plain words, on/off, times in 7 days). It is the inspector section `health`. iPhone 402, iPad 1180; light and dark.
import "../helpers/hermetic.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { newPage, useBrowser } from "../helpers/browser.mjs";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hp-")));
process.env.PHI_HOME = dir; process.env.STATE_EVENTS = join(dir, "events");
const { startRemoteHub } = await import("../../plugins/remote/hub/remote-hub.ts");
const { inspectorHub } = await import("../../plugins/remote/hub/inspector-routes.ts");
const { healthHub } = await import("../../plugins/health/hub.ts");
const { alertsSections } = await import("../../plugins/health/alerts.ts"), { RULES } = await import("../../plugins/health/settings.ts");
const token = "h".repeat(32), headers = { authorization: `Bearer ${token}`, "content-type": "application/json" }, H = 3_600_000, noon = new Date().setHours(12, 0, 0, 0);
const row = (key, name, x) => ({ key, name, from: "health", to: "main", at: noon, text: `${name} went wrong`, state: "fixed", ...x });
const made = { days: 7, receiver: "main", happened: [row("disk", "Mac disk", { state: "open", handed: { to: "ops", at: noon } }), row("build:o/app#7:red", "Pull request stuck", { at: noon - 24 * H, over: noon - 23 * H, text: `o/app#7 <b>lint</b>: ${"a long reason ".repeat(20)}` }),
	row("old-versions", "Old version", { at: noon - 25 * H, to: "", state: "told" })], others: [row("gpu:1", "a-very-long-check-name-without-spaces", { from: "robot-with-a-long-name", to: "session-with-a-long-name", at: noon - 100 * H, over: noon - 30 * H })],
	rules: RULES.map(r => ({ id: r.id, name: r.name, text: r.say(r.limits), on: r.on, times: r.id === "disk" ? 1 : 0 })) };
/** PAGE_DATA: a file with real data, for pictures (PAGE_SHOTS: the folder they go to). */
let data = process.env.PAGE_DATA ? JSON.parse(readFileSync(process.env.PAGE_DATA, "utf8")) : made;
useBrowser();
let hub, base, beat;
const send = () => fetch(`${base}/agent/one`, { method: "PUT", headers, body: JSON.stringify({ name: "one", named: true, cwd: dir, busy: false, messages: [{ id: "1", role: "user", text: "hello" }] }) });
test.before(async () => {
	mkdirSync(join(dir, "config")); writeFileSync(join(dir, "config/inspector.json"), JSON.stringify({ tabs: [{ name: "Info", icon: "info", sections: ["info"] }, { name: "Health", icon: "monitor", sections: ["health"] }] }));
	const show = () => alertsSections(data).map((s, i) => i ? s : { ...s, title: `${s.title}, as of 12:34` });
	hub = await startRemoteHub({ token, port: 0, transports: [], home: dir, phiHome: dir, plugins: [inspectorHub(), healthHub(show)] }); base = `http://127.0.0.1:${hub.port}`;
	await send(); beat = setInterval(() => void send().catch(() => {}), 2000);
});
test.after(async () => { clearInterval(beat); await hub.close(); });

const VIEWS = { iphone: { width: 402, height: 874 }, ipad: { width: 1180, height: 820 } };
async function open(t, view, colorScheme) {
	const page = await newPage(t, { viewport: VIEWS[view], hasTouch: true, colorScheme, deviceScaleFactor: process.env.PAGE_SHOTS ? 2 : 1 }), errors = [];
	page.on("pageerror", e => errors.push(e.message));
	await page.addInitScript(() => { localStorage.phiRemoteSession = "one"; });
	await page.goto(`${base}/#token=${token}`);
	await page.waitForFunction(() => typeof current !== "undefined" && current?.id === "one" && !!inspTabOf("health"));
	await page.evaluate(() => inspGo({ type: "open", tab: inspTabOf("health") }));
	await page.waitForSelector("#inspHealth .hl-row"); await page.waitForTimeout(400); // the inspector slides in
	return { page, errors };
}
const shot = (page, name) => process.env.PAGE_SHOTS && page.screenshot({ path: join(process.env.PAGE_SHOTS, `${name}.png`) });

for (const view of ["iphone", "ipad"]) for (const scheme of ["light", "dark"]) test(`${view}, ${scheme}: both parts fit, are readable and have no errors`, async t => {
	const { page, errors } = await open(t, view, scheme);
	const fits = () => page.evaluate(() => { const box = document.querySelector("#inspHealth .hl"), r = box.getBoundingClientRect(); return { inside: [...box.querySelectorAll("*")].every(x => { const q = x.getBoundingClientRect(); return !q.width || q.left >= r.left - 1 && q.right <= r.right + 1; }), wide: r.width, low: Math.min(...[...box.querySelectorAll("button")].map(b => b.getBoundingClientRect().height)) }; });
	await page.evaluate(() => { for (const x of document.querySelectorAll("#inspHealth details")) x.open = true; });
	let f = await fits(); assert.ok(f.inside && f.wide > 150 && f.low >= 44, JSON.stringify(f));
	await page.evaluate(() => { for (const x of document.querySelectorAll("#inspHealth details")) x.open = false; });
	await shot(page, `${view}-${scheme}-happened`);
	await page.click('[data-hl="rules"]'); f = await fits(); assert.ok(f.inside, JSON.stringify(f));
	assert.equal(await page.locator("#inspHealth .hl-rule").count(), RULES.length);
	const low = await page.evaluate(() => [...document.querySelectorAll("#inspHealth .hl-top")].filter(x => Math.abs(x.firstChild.getBoundingClientRect().top - x.lastChild.getBoundingClientRect().top) > 4).map(x => x.innerText));
	assert.deepEqual(low, [], "On and Fixed stand beside the title"); assert.doesNotMatch(await page.locator("#inspHealth .hl-note").first().innerText(), /\.$/);
	await shot(page, `${view}-${scheme}-rules`); assert.deepEqual(errors, []);
});

if (!process.env.PAGE_DATA) test("what happened: open first, whom it went to, when it was fixed; a row opens; the list keeps it open when it is read again", async t => {
	const { page } = await open(t, "ipad", "light"), text = async s => (await page.locator(`#inspHealth ${s}`).allInnerTexts()).map(x => x.trim());
	assert.deepEqual(await text(".hl>h3"), ["Open now", "Yesterday"]);
	assert.deepEqual(await text(".hl>.hl-row .hl-top i"), ["Open", "Fixed 13:00", "Told once"]);
	assert.match((await text(".hl>.hl-row small"))[0], /^12:00, sent to main, handed to ops$/); assert.match((await text(".hl>.hl-row small"))[2], /only on this page/);
	assert.match((await text(".hl>.hl-row .hl-text"))[1], /<b>lint<\/b>/, "text, never markup");
	await page.locator("#inspHealth .hl>.hl-row summary").nth(1).click();
	data = { ...made, problem: "health.json is missing; health alerts go to main" };
	await page.evaluate(() => { inspGo({ type: "open", tab: "info" }); }); await page.evaluate(() => { inspGo({ type: "open", tab: inspTabOf("health") }); });
	await page.waitForSelector("#inspHealth .hl-bad"); assert.deepEqual(await text(".hl-bad"), [data.problem]);
	assert.equal(await page.locator("#inspHealth .hl>.hl-row").nth(1).getAttribute("open"), ""); assert.match((await text(".hl-more>summary"))[0], /From other programs \(1\)/);
	data = made; await page.click('[data-hl="rules"]');
	assert.match((await text(".hl-rule.off"))[0], /Old version\s+Page only/); assert.match((await text(".hl-rule"))[2], /Mac disk\s+On\s+Less than 15 GB free; over again at 17 GB\s+1× in 7 days/);
});
