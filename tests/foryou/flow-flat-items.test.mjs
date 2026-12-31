// @area 4u @speed commit
// @passes-on-base 2026-12-30: only the tests of the removed tool left; the command's are in flow-4u-command.test.mjs
// brook 11-10: "4u item only have two status: comment (select, add to input box, discuss/do) and drop." "simple is greatest".
// add(text, source, refs?), update(id, text), remove(id, why), list; sessions call them through scripts/4u.mjs (12-30).
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getItem } from "../../plugins/foryou/db.ts";
import { addItem, updateItem, removeItem, listItems } from "../../plugins/foryou/items.ts";

const dir = () => { const d = mkdtempSync(join(tmpdir(), "fy-flat-")); return d; };
test("add: text + source (+refs) puts one row on the list", () => {
	const d = dir(), it = addItem({ text: "Parker: reply about the demo", source: "WeChat: Parker", refs: ["m1"] }, d, undefined, { kind: "direct-prompt" });
	assert.ok(it?.id);
	assert.deepEqual(listItems(d).map(i => [i.id, i.text, i.source]), [[it.id, "Parker: reply about the demo", "WeChat: Parker"]]);
	assert.equal(addItem({ text: " ", source: "x" }, d, undefined, { kind: "direct-prompt" }), undefined, "empty text refused");
});

test("update: new text replaces the row's text", () => {
	const d = dir(), it = addItem({ text: "old", source: "Pi" }, d, undefined, { kind: "direct-prompt" });
	assert.equal(updateItem(it.id, "Draft ready: 'Thanks, Friday works'", d), true);
	assert.equal(listItems(d)[0].text, "Draft ready: 'Thanks, Friday works'");
	assert.equal(updateItem("nope", "x", d), false);
});

test("remove: id + why takes the row off (logged, never erased)", () => {
	const d = dir(), it = addItem({ text: "t", source: "Pi" }, d, undefined, { kind: "direct-prompt" });
	assert.equal(removeItem(it.id, "brook replied", d), true);
	assert.equal(listItems(d).length, 0);
	assert.match(getItem(it.id, d).closed_why, /brook replied/);
	assert.equal(removeItem(it.id, "again", d), false);
});
