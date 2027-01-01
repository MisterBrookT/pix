// @area 4u @speed pr
// @passes-on-base 2027-01-02: the page cases moved to core/flow-same-on-phone.test.mjs; what the Mac hands over is checked here without phi
// brook 11-09: "ipad side, you could see the inconsistency. currently we do have 3 4u items, right? it only showed 2 cards.
// while not showing them default. they fold into '2 cards' right now, that is bad. also, the worker in the ipad not same on
// mac... the page structure, this detail, should aligned. add tests".
// One state: what the Mac draws (forYouLines, the worker widget) is what it hands to the phone. That the page draws it: core/flow-same-on-phone.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addLive } from "../helpers/fy-live.mjs";
import { addItem } from "../../plugins/foryou/items.ts";
import { forYouLines, forYouRows, forYouStrip, readFolded } from "../../plugins/foryou/for-you-list.ts";
// brook 2026-11-22 (/strip): these rules describe the full strip; lean (the default) folds it to one line each.
{ const { createJiti: cj } = await import("jiti"); (await cj(import.meta.url).import("../../plugins/shared/strip-registry.ts")).applyStripPreset("full", false); }

const { renderWidget } = await import("../../plugins/subagents/subagent-widget.ts"); // Phi draws the lines since pi-subagents 0.87
const theme = { fg: (_c, s) => s, bold: s => s };
const now = Date.now();
const job = (id, agent, task, model, ago) => ({ asyncId: id, asyncDir: `/tmp/${id}`, status: "running", mode: "single", agents: [agent], stepsTotal: 1, startedAt: now - ago, updatedAt: now, steps: [{ agent, status: "running", label: task, model, startedAt: now - ago }] });

function state() {
	const d = mkdtempSync(join(tmpdir(), "fy-parity-")); mkdirSync(join(d, "memory")); 	addLive(d, { source: "WeChat: Noel", sourceKey: "wechat:k", who: "Noel", why: "Noel asks for the CSV" });
	addItem({ text: "Finish the reimbursement Monday", source: "Feishu: Chen Kai" }, d, undefined, { kind: "direct-prompt" });
	addItem({ text: "Weekly review: 3 forwarded, 1 dropped", source: "4u", sourceKey: "foryou:filter-review" }, d, undefined, { kind: "direct-prompt" });
	// The Mac subagent widget, drawn once: it publishes its rows for the phone.
	let factory, sub; const rows = process.stdout.rows; process.stdout.rows = 60;
	renderWidget({ hasUI: true, ui: { setWidget: (_k, v) => { factory = v; }, getToolsExpanded: () => false } }, [job("a1", "worker", "split mlkit core", "anthropic/claude-opus-5-5", 476_000), job("a2", "scout", "map the relay", "openai/gpt-6.1-sol", 12_000)], (key, rows) => { assert.equal(key, "subagents"); sub = rows; });
	/* A stub tui and dispose (11-12 hang: tui=undefined left the 80 ms spinner timer throwing forever). */
	const w = factory({ requestRender() {} }, theme), macSub = w.render(100).map(l => l.trim().replace(/^\S+\s+/, "")); w.dispose?.();
	process.stdout.rows = rows;
	return { d, macSub, sub };
}

// Rule (brook, AGENTS.md before 11-09): every user-visible change must reach the iPhone too: the phone page shows and does the same as the Mac,
// through the relay, tested in the phone browser test. Proactive rule: one list, shown everywhere (Mac, iPhone, @ in Pi).
test("11-09 brook 'we do have 3 4u items, it only showed 2 cards': one strip model, the Mac's count and rows", { timeout: 20_000 }, () => {
	const { d, macSub, sub } = state();
	const strip = forYouStrip(d), mac = forYouLines(forYouRows(d));
	assert.equal(strip.count, 3, "ask + two cards");
	assert.deepEqual(mac, ["4u 3"], "brook 12-13: the Mac at rest is one line");
	const pop = forYouLines(forYouRows(d), strip.rows[0].id).slice(0, 3).map(l => l.slice(3));
	assert.deepEqual(strip.rows.map(r => `${r.from}  ${r.text}`), pop, "phone rows carry the Mac popup's label and text, in Mac order");
	assert.equal(strip.folded, false, "open by default");
	assert.deepEqual(macSub, ["worker  split mlkit core  7m56s  opus 5.5", "scout  map the relay  12s  gpt-6.1-sol"]);
	assert.deepEqual(sub.map(r => r.line), macSub, "the phone's subagent text is the Mac widget's text");
});
