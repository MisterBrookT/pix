// @area 4u @speed pr
// @passes-on-base moved from phi's hub to the stand-in (tests/stand-in); what it checks of pix is the same
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filteredView, readRules } from "../../plugins/foryou/filtered.ts";
import * as db from "../../plugins/foryou/db.ts";
import { forYouHub, forYouRelayAllowed } from "../../plugins/foryou/hub.ts";
import { startHost } from "../stand-in/host.mjs";

// brook 11-20 (2026-11-20): "redesign the 4u data model to be minimal": batches come from foryou.db messages, not judgments.jsonl.
const tmp = () => {
	const d = mkdtempSync(join(tmpdir(), "fy-filt-")); mkdirSync(join(d, "memory"), { recursive: true });
	const r1 = db.startRound(d);
	db.saveMessages([{ id: "36396", source: "WeChat: 盟军四人帮", sourceKey: "wechat:10000000004@chatroom", time: "15:10", sender: "A", text: "hello", verdict: "drop" }], r1, d);
	const r2 = db.startRound(d);
	db.saveMessages([{ id: "om_1", source: "Feishu: G", sourceKey: "feishu:oc_1", time: "", sender: "B", text: "", verdict: "pass", itemId: "x1" }], r2, d);
	return d;
};

test("filtered view lists judged batches newest first (verdict, reason, messages); errors left out", () => {
	const v = filteredView(tmp());
	assert.deepEqual(v.batches.map(b => [b.source, b.count, b.pass, b.why]), [["Feishu: G", 1, true, "round: 1 item"], ["WeChat: 盟军四人帮", 1, false, "round: nothing for brook"]]);
	assert.equal(v.batches[1].msgs[0].text, "hello");
});

test("hub: GET filtered, bring a dropped batch back to the open session, set a chat rule; all allowed through the relay", async (t) => {
	const d = tmp(), token = "t".repeat(32);
	const hub = await startHost({ token, plugins: [forYouHub({ dir: d, parents: () => ({}) })] });
	t.after(() => hub.close());
	const call = (path, body) => fetch(`http://127.0.0.1:${hub.port}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const list = await (await call("/api/foryou/filtered")).json();
	const dropped = list.batches.find(b => !b.pass);
	assert.equal((await call(`/api/foryou/filtered/${dropped.id}/back`, {})).status, 503, "no session open: nothing to bring it back to");
	hub.sessions.push({ id: "s-open", name: "phi", cwd: "/w", busy: false });
	assert.equal((await call(`/api/foryou/filtered/${dropped.id}/back`, { session: "s-open" })).status, 200);
	const told = [...hub.queued, ...hub.notes]; assert.deepEqual(told.map(x => x.session), ["s-open"], "told once, to that session");
	assert.match(told[0].text, /brought back a batch[\s\S]*盟军四人帮[\s\S]*\[36396\] 15:10 A: hello/);
	assert.equal((await (await call("/api/foryou/filtered")).json()).batches.find(b => b.id === dropped.id).broughtBack, true);
	assert.equal((await call("/api/foryou/filtered/nope/back", { session: "s-open" })).status, 404);
	assert.equal((await call("/api/foryou/filtered/rule", { sourceKey: "wechat:10000000004@chatroom", rule: "show" })).status, 200);
	assert.deepEqual(readRules(d), { "wechat:10000000004@chatroom": "show" });
	assert.equal((await call("/api/foryou/filtered/rule", { sourceKey: "wechat:x", rule: "maybe" })).status, 400);
	for (const [p, m] of [["/api/foryou/filtered", "GET"], [`/api/foryou/filtered/${dropped.id}/back`, "POST"], ["/api/foryou/filtered/rule", "POST"]]) assert.ok(forYouRelayAllowed(p, m), p);
});


// The phone UI for this list is the 4u feed log now (brook 11-15): tests/foryou/flow-log.test.mjs.
