// @area interface @speed pr
// The stand-in page is no kinder than the contract: it has every name, id, style variable and place that pixInterface.page lists, and
// defines nothing else. So a piece that uses more of phi's page fails in pix's own tests.
import test from "node:test";
import assert from "node:assert/strict";
import { useBrowser, newPage } from "../helpers/browser.mjs";
import { startHost } from "./host.mjs";
import { contract, PLACES } from "./page.mjs";

useBrowser();
const none = { css: [], js: [] };
const open = async (t, options) => {
	const host = await startHost(options); t.after(() => host.close());
	const page = await newPage(t, { viewport: { width: 1180, height: 820 } }), errors = []; page.on("pageerror", e => errors.push(e.message));
	await page.goto(host.url); return { host, page, errors };
};

test("it has the whole contract and no other name", async t => {
	const { page, errors } = await open(t, { pieces: none });
	assert.deepEqual([...contract.after].sort(), [...PLACES].sort());
	assert.deepEqual(await page.evaluate(names => names.filter(n => { try { return (0, eval)(`typeof ${n}`) === "undefined"; } catch { return true; } }), contract.names), []);
	assert.deepEqual(await page.evaluate(ids => ids.filter(id => !document.getElementById(id)), contract.ids), []);
	assert.deepEqual(await page.evaluate(vars => vars.filter(v => !getComputedStyle(document.documentElement).getPropertyValue(v)), contract.vars), []);
	const own = await page.evaluate(() => { const f = document.createElement("iframe"); document.body.append(f); const clean = new Set(Object.getOwnPropertyNames(f.contentWindow)); return Object.getOwnPropertyNames(window).filter(n => !clean.has(n) && !/^\d+$/.test(n)); });
	assert.deepEqual(own.filter(n => !contract.names.includes(n)), [], "nothing extra on window");
	for (const n of ["token", "events", "wsState", "keyEntries", "toBottom"]) assert.equal(await page.evaluate(n => (0, eval)(`typeof ${n}`), n), "undefined", `${n} is phi's own`);
	assert.deepEqual(errors, []);
});

test("a piece at an unknown place stops the page; one that uses an unlisted name fails", async t => {
	await assert.rejects(startHost({ pieces: { css: [], js: [{ feature: "x", file: "x.ts", after: "script:nowhere", text: "" }] } }), /x\.ts: no place script:nowhere/);
	const { errors } = await open(t, { pieces: { css: [], js: [{ feature: "x", file: "x.ts", after: "script:keys", text: "keyEntries();" }] } });
	assert.match(errors.join(), /keyEntries is not defined/);
});

test("all of pix's pieces load on it, and a route needs the token", async t => {
	const { host, errors } = await open(t, {});
	assert.deepEqual(errors, []);
	assert.equal((await fetch(`http://127.0.0.1:${host.port}/api/foryou`)).status, 401);
});

test("inspGo: tab and open show, toggle closes only the shown tab, an unknown tab is the last one", async t => {
	const { page } = await open(t, { pieces: none, sessions: [{ id: "s1", name: "one", cwd: "/r", busy: false }] });
	await page.locator('[data-id="s1"]').waitFor(); await page.evaluate(() => open("s1")); // the inspector shows beside a session
	const after = ev => page.evaluate(ev => { inspGo(ev); const on = document.querySelector('#inspector [aria-selected="true"]'); return [!document.getElementById("inspector").hidden, on?.dataset.inspTab]; }, ev);
	assert.deepEqual(await after({ type: "tab", tab: "board" }), [true, "board"]);
	assert.deepEqual(await after({ type: "toggle", tab: "files" }), [true, "files"]);
	assert.deepEqual(await after({ type: "toggle", tab: "files" }), [false, "files"]);
	assert.deepEqual(await after({ type: "open", tab: "gone" }), [true, "files"]);
	assert.deepEqual(await after({ type: "close" }), [false, "files"]);
});

test("the inspector is as narrow as phi's (measured 2027-01-02)", async t => {
	const { page } = await open(t, { pieces: none, sessions: [{ id: "s1", name: "one", cwd: "/r", busy: false }] });
	await page.locator('[data-id="s1"]').waitFor(); await page.evaluate(async () => { await open("s1"); inspSection("info", "Info", "x", document.createElement("div")); inspGo({ type: "open", tab: "info" }); });
	for (const [width, section] of [[1180, 164], [402, 382]]) { await page.setViewportSize({ width, height: 820 }); assert.equal(await page.evaluate(() => document.getElementById("x").getBoundingClientRect().width), section); }
});
