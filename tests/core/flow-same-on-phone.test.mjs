// @area ui-phone @speed pr
// @passes-on-base 2027-01-02: four files in one (flow-one-screen-state, flow-mac-phone-same-items, flow-mac-ipad-parity, flow-rows-one-check); the checks are the same
// One session, built by the real code of both repos, read on the Mac and on the page: the same 4u rows, plan, workers, status, footer, working
// line and tool output. What the Mac hands over is checked without phi in each part's own tests.
// brook 11-09: "ipad, mac, iphone side'd better share some same status, so that no one drift". "currently we do have 3 4u items, right? it only
// showed 2 cards. while not showing them default ... also, the worker in the ipad not same on mac... the page structure, this detail, should aligned."
// brook 11-14: "the filter in iPhone or iPad is not consistent with what is shown in Mac. This is a long-term problem in our extension."
// brook 11-17, on an iPad screenshot: "Each worker have their checking time. While in mac side.. All check happened in once? Also for style, the
// spinner not the same dude." One check time, in the status; a running row spins with the Mac's frames.
// brook 11-26: todo, 4u and helper rows are in the inspector; only the counts line stays above the input. 12-13: on the monitor 4u never folds.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { createAllToolRenderers } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/renderers/index.js";
import { addLive } from "../helpers/fy-live.mjs";
import { openInspector } from "../helpers/inspector.mjs";
process.env.PHI_PACKAGES = join(import.meta.dirname, "../.."); // phi's page with pix's pieces, also when this file is run by hand
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-same-"));
const { addItem } = await import("../../plugins/foryou/items.ts"), { forYouStrip, setFolded } = await import("../../plugins/foryou/for-you-list.ts"), { forYouHub } = await import("../../plugins/foryou/hub.ts");
await import("../../plugins/foryou/phi-registrations.ts");
const { phoneRows, widgetLines } = await import("../../plugins/subagents/subagent-widget.ts"), { publishSubagentChecks } = await import("../../plugins/shared/subagent-line.ts");
const { SUBAGENT_SPINNER_FRAMES, SUBAGENT_SPINNER_INTERVAL_MS } = await import("../../plugins/shared/subagent-spinner.ts");
const { renderTodoList } = await import("../../plugins/todo/todo-list.ts"), { statusText } = await import("../../plugins/job/index.ts");
const { screenRows, statusPart, todoPart } = await import("../../plugins/core/screen-state.ts"), { liveSession } = await import("../../plugins/core/live-session.ts");
const { liveActivity, liveLine } = await import("../../plugins/core/live-line.ts"), { recordToolRenderers } = await import("../../plugins/core/shown-renderers.ts");
const { startRemoteHub } = await import("../../plugins/remote/hub/remote-hub.ts"), { remoteMessages } = await import("../../plugins/remote/session/remote-state.ts");

initTheme();
const now = Date.now(), checkAt = now + 5 * 60_000;
const plain = { fg: (_c, s) => s, bold: s => s };
const jobs = [
	{ asyncId: "a1", status: "running", mode: "single", startedAt: now - 65_000, steps: [{ agent: "worker", label: "fix spinner", status: "running", model: "anthropic/claude-opus-4-5" }] },
	{ asyncId: "a2", status: "running", mode: "single", startedAt: now - 5000, steps: [{ agent: "scout", label: "read rows", status: "running" }] },
	{ asyncId: "a3", status: "failed", mode: "single", startedAt: now - 9000, updatedAt: now - 1000, steps: [{ agent: "reviewer", label: "review", status: "failed" }] },
];
publishSubagentChecks([{ role: "subagent", id: "a1" }, { role: "subagent", id: "a2" }], checkAt);
const workers = phoneRows(jobs);
/** A helper line without its glyph; the clock ticks between two renders, so the time used reads T. */
const line = s => s.trim().slice(1).replace(/\s+/g, " ").replace(/\b(\d+m)?\d+s\b/, "T").trim();
const todo = todoPart([{ id: 1, text: "find drift", status: "done" }, { id: 2, text: "fix rows", status: "active" }, { id: 3, text: "ship", status: "pending" }]);
const footer = { metrics: "CH 73.1% 58.2%/220k", right: "claude-opus-5-5 low" };

const many = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
const TOOLS = [["bash", { command: "ls" }, many(30)], ["grep", { pattern: "x" }, many(30)], ["find", { pattern: "*" }, many(30)], ["ls", { path: "." }, many(30)], ["read", { path: "a.txt" }, many(30)], ["write", { path: "b.txt", content: "x" }, "Wrote b.txt"], ["web_search", { query: "q" }, many(30)]];

/** Lines of output the Mac's own Pi renderer shows for a collapsed, successful result (no hint lines). */
function macLines(name, args, out) {
	const r = createAllToolRenderers()[name];
	const theme = { fg: (_c, t) => t, bold: t => t, bg: (_c, t) => t };
	const keep = name in createAllToolRenderers() ? null : 10;  // Pi's fallback renderer shows 10 for any other tool
	if (keep !== null) return out.split("\n").slice(0, keep);
	const comp = r.renderResult({ content: [{ type: "text", text: out }], details: {} }, { expanded: false, isPartial: false }, theme, { args, state: {}, isError: false, showImages: false, cwd: "/tmp", lastComponent: undefined, expanded: false });
	const text = (comp?.render?.(200) ?? []).join("\n");
	return text.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map(l => l.trim()).filter(l => /^line \d+$/.test(l) || l === "Wrote b.txt");
}

test("tool output: the phone preview is the Mac renderer's own collapsed text", () => {
	for (const [name, args, out] of TOOLS) {
		if (createAllToolRenderers()[name]) recordToolRenderers(name, () => createAllToolRenderers()[name]);
		const [m] = remoteMessages([{ role: "assistant", timestamp: 1, content: [{ type: "toolCall", id: "x", name, arguments: args }] }, { role: "toolResult", toolCallId: "x", content: [{ type: "text", text: out }] }]);
		const phone = m.tools[0].preview.split("\n").map(l => l.trim()).filter(l => /^line \d+$/.test(l) || l === "Wrote b.txt");
		assert.deepEqual(phone, macLines(name, args, out), `${name}: phone preview == Mac collapsed lines`);
	}
});

/** The text the Mac's footer plugin hands Pi's Working row while a turn runs, for these statuses. */
async function macWorkingRow(statuses) {
	const { createJiti } = await import("jiti");
	const { default: footer } = await createJiti(import.meta.url).import("../../plugins/footer/index.ts");
	const handlers = new Map(); let widget, msg;
	const pi = { events: { on: (n, f) => handlers.set(n, f), emit: (n, d) => handlers.get(n)?.(d) }, on: (n, f) => handlers.set("pi:" + n, f), registerCommand() {}, registerShortcut() {}, registerTool() {}, registerFlag() {}, getFlag() {}, appendEntry() {}, sendMessage() {} };
	footer(pi);
	const ctx = { hasUI: true, cwd: "/tmp", sessionManager: { getSessionId: () => "s", getSessionFile: () => undefined, getEntries: () => [], getLeafId: () => null }, ui: { setFooter: f => f({ requestRender() {} }, { fg: (_c, t) => t }, { getExtensionStatuses: () => statuses, onBranchChange: () => () => {}, getGitBranch: () => null }), setWidget: (k, f) => { if (k === "phi-status") widget = f; }, setStatus() {}, setWorkingMessage: m => { msg = m; } }, getContextUsage: () => undefined, model: undefined };
	await handlers.get("pi:session_start")?.({}, ctx);
	handlers.get("pi:agent_start")?.({}, ctx);
	const row = widget({ requestRender() {} }, { fg: (_c, t) => t }); row.render(80); row.dispose?.();
	return msg;
}

test("Mac helper rows carry no check time of their own", () => {
	assert.ok(workers[0].nextCheckAt, "the data still has the check");
	const mac = widgetLines(jobs, plain, 200, now);
	for (const l of mac) assert.doesNotMatch(l, /check|\d\d:\d\d/);
	assert.equal(mac[2][0], "✗"); assert.ok(SUBAGENT_SPINNER_FRAMES.includes(mac[0][0]));
});

const WORD = liveLine({ busy: true }); // phi alone says the word; the rule here is that the page shows that one
assert.match(WORD, /^\w+(\.\.\.)?$/, "one word, no wait in it");

for (const [layout, viewport] of [["iPhone", { width: 402, height: 874 }], ["iPad", { width: 1180, height: 820 }], ["monitor", { width: 1920, height: 1080 }]]) {
	test(`the page shows what the Mac shows (${layout} ${viewport.width})`, { timeout: 60_000 }, async t => {
		const d = mkdtempSync(join(tmpdir(), "fy-same-")); mkdirSync(join(d, "memory"));
		addLive(d, { source: "WeChat: Noel", sourceKey: "wechat:k", who: "Noel", why: "Noel asks for the CSV" });
		addItem({ text: "Finish the reimbursement Monday", source: "Feishu: Chen Kai" }, d, undefined, { kind: "direct-prompt" });
		addItem({ text: "Weekly review: 3 forwarded, 1 dropped", source: "4u", sourceKey: "foryou:filter-review" }, d, undefined, { kind: "direct-prompt" });
		const token = "p".repeat(32), hub = await startRemoteHub({ token, port: 0, home: d, plugins: [forYouHub({ dir: d, start: async () => {} })] }), browser = await chromium.launch();
		t.after(async () => { setFolded(false); await browser.close(); await hub.close(); });
		const base = `http://127.0.0.1:${hub.port}`, headers = { authorization: `Bearer ${token}` };
		const tools = TOOLS.map(([name, args, out], i) => remoteMessages([{ role: "assistant", timestamp: 1, content: [{ type: "toolCall", id: `t${i}`, name, arguments: args }] }, { role: "toolResult", toolCallId: `t${i}`, content: [{ type: "text", text: out }] }])[0].tools[0]);
		/** The session as the Mac sends it; `status` = its status text. */
		const put = async (id, { busy = false, status, rows = [], ...parts } = {}) => {
			const live = liveSession({ busy, screen: screenRows({ ...parts, status: statusPart(status, busy), subagents: rows }), footer: { ...footer, ...(status ? { status } : {}) }, subagents: rows });
			const r = await fetch(`${base}/agent/${id}`, { method: "PUT", headers, body: JSON.stringify({ name: id, named: true, cwd: "/tmp", messages: [{ id: "u", role: "user", text: `hello ${id}` }, { id: "a", role: "assistant", text: "ok", tools }], ...live }) });
			assert.ok(r.ok, `${id}: ${r.status}`); return live;
		};
		const full = { todo, rows: workers, status: statusText(0, 2, checkAt) };
		await put("main", { ...full, foryou: forYouStrip(d) });
		const page = await (await browser.newContext({ viewport, hasTouch: layout !== "monitor" })).newPage();
		const errors = []; page.on("pageerror", e => errors.push(e.message));
		await page.addInitScript(() => { localStorage.phiWs = JSON.stringify({ insp: true }); localStorage.phiRemoteSession = "main"; localStorage.phiFyView = "chat"; localStorage.phiLiveFold = "1"; /* an old phone-only fold: must not hide the rows */ });
		await page.goto(`${base}/#token=${token}`); await openInspector(page);
		await page.locator("#liveStrip .fy-row").nth(2).waitFor({ timeout: 12_000 }); await page.locator("#helpers .sa-row").nth(2).waitFor();

		// 4u: the same rows, open; the Mac's count as the heading
		const head = page.locator("#liveStrip [data-lv-fold]"), fy = forYouStrip(d).rows;
		if (layout === "monitor") assert.equal(await head.count(), 0, "no fold or count under the inspector's 4u header");
		else { assert.match((await head.textContent()).trim(), /^4u 3$/, "the Mac count, not '2 cards'"); assert.equal(await head.getAttribute("aria-expanded"), "true", "open by default"); }
		assert.deepEqual((await page.locator("#liveStrip .fy-row").allTextContents()).map(s => s.replace(/(Do|×|Decide)+$/, "").trim()), fy.map(r => `${r.from ?? ""}${r.text}`));

		// workers: the Mac's lines, its glyphs, its spinner
		const rows = await page.locator("#helpers .sa-row").allTextContents();
		assert.deepEqual(rows.map(line), widgetLines(jobs, plain, 200, Date.now()).map(line), "same text, no check"); assert.equal(rows[2].trim()[0], "✗", "same glyph for a failed row");
		const seen = new Set();
		for (let i = 0; i < 6; i++) { seen.add(await page.locator("#helpers .sa-row .spin").first().textContent()); await page.waitForTimeout(SUBAGENT_SPINNER_INTERVAL_MS / 2); }
		for (const f of seen) assert.ok(SUBAGENT_SPINNER_FRAMES.includes(f), `Mac frame: ${f}`);
		assert.ok(seen.size > 1, "it moves"); assert.deepEqual(await page.evaluate(() => [...SPIN]), SUBAGENT_SPINNER_FRAMES);

		// plan, status (one check time on the whole page), footer, and where they are
		const active = renderTodoList(todo.items, 200).find(l => l.startsWith("> "));
		assert.equal(`> 2 ${await page.locator("#todoNow").textContent()}`, active, "plan line"); assert.equal(await page.locator("#todoCount").textContent(), `${todo.done}/${todo.total}`, "plan count");
		const text = await page.evaluate(() => document.body.innerText); assert.equal((text.match(/check \d\d:\d\d/g) || []).length, 1, `one check time on the page:\n${text}`);
		const visible = sel => page.$$eval(sel, els => els.filter(e => e.offsetParent !== null).map(e => e.textContent.replace(/\s+/g, " ").trim()).join(" "));
		assert.match(await visible("#wsStrip button"), /2 helpers.*check \d\d:\d\d/, "the strip carries the status");
		const foot = await visible("#piFooter"); // it drops what does not fit, the cache rate first: the iPhone keeps the context and the model
		for (const s of [layout === "iPhone" ? "58.2%/220k" : footer.metrics, footer.right]) assert.ok(foot.includes(s), `footer has ${s}: ${foot}`);
		assert.ok(await page.evaluate(() => ["todoBar", "liveStrip", "helpers"].every(id => document.getElementById(id).closest("#inspector"))), "the rows are in the inspector"); assert.ok(await page.isVisible("#wsStrip"), "the counts line is above the input");

		// tool output: as much as the Mac shows collapsed
		for (const [i, [name, args, out]] of TOOLS.entries()) {
			const shown = await page.$eval(`[data-tool="t${i}"]`, el => [...el.querySelectorAll("pre:not(.tool-in)")].map(p => p.textContent).join("\n").split("\n").map(l => l.trim()).filter(l => /^line \d+$/.test(l) || l === "Wrote b.txt"));
			assert.deepEqual(shown, macLines(name, args, out), `${name}: phone tool output == Mac collapsed output`);
		}
		await page.screenshot({ path: `.shots/same-${layout}.png` });

		// jobs alone: the status text as it is, in the inspector
		await put("main", { todo, status: "2 background jobs, next check 18:04" });
		await page.waitForFunction(() => document.getElementById("inspJobNote")?.textContent.trim() === "2 background jobs, next check 18:04", null, { timeout: 5000 });
		// the Mac's fold reaches the phone with its next snapshot (11-20); the monitor never folds
		if (layout !== "monitor") { setFolded(true); await put("main", { ...full, foryou: forYouStrip(d) }); await page.locator("#liveStrip [data-lv-fold]").waitFor(); await page.waitForFunction(() => !document.querySelector("#liveStrip .fy-row")); }

		// the working line: Pi's own word on the Mac and on the page, a wait never in it; the lists say what the session does
		for (const [id, status, live, statuses] of [["think", undefined, liveActivity({ busy: true }), []], ["wait", "Waiting on phi", "Waiting on phi", [["phi-background", "1 job running"]]]]) {
			assert.equal((await put(id, { busy: true, status })).screen.find(r => r.kind === "working").working.text, WORD, `${id}: the working part`);
			assert.equal(await macWorkingRow(new Map(statuses)), undefined, `${id}: the Mac's Working row keeps Pi's own text (never set)`);
			assert.equal((await (await fetch(`${base}/api/sessions`, { headers })).json()).find(x => x.id === id)?.live, live, `${id}: hub live`);
			const row = page.locator(`#sessions .row[data-id="${id}"]`); await row.waitFor({ state: "attached" }); await row.locator(".state.working").waitFor({ state: "attached" });
			await row.evaluate(e => e.click()); await page.getByText(`hello ${id}`).first().waitFor();
			await page.waitForFunction(w => document.querySelector("#thinking .tl-t")?.textContent === w, WORD, { timeout: 5000 });
		}
		assert.deepEqual(errors, []);
	});
}
