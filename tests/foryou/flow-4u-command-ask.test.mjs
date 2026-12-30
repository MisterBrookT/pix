// @area 4u @speed pr
// brook 2026-12-30 (via the lead): his yes to a memory change is held in code. `4u.mjs remember` writes nothing; it leaves a request, and
// the session asks him Save / Don't save / own words with the next tool result, of any tool. No UI: not saved. Once per request.
import { fakeSession, folder, MEMORY } from "../helpers/fy-command.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-online-"));
(await import("../../plugins/shared/presence.ts")).markBrookMessage(Date.now()); // offline, a question answers itself with Don't save

const plain = { fg: (_c, t) => t, bold: t => t };
/** A screen that answers the question: a label, or {typed}. `shown`: what it drew. */
const screen = answer => {
	const shown = [], most = { open: 0, max: 0 };
	return { shown, most, ui: { mode: "print", hasUI: true, ui: { notify() {}, custom: f => new Promise(res => {
		most.max = Math.max(most.max, ++most.open); shown.push(f({ requestRender() {} }, plain, {}, () => {}).render(200).join("\n"));
		setTimeout(() => { most.open--; res(answer.typed ? { answer: answer.typed, wasCustom: true } : { answer, wasCustom: false }); }, 5);
	}) } } };
};
const memory = dir => readFileSync(join(dir, "memory", "SKILL.md"), "utf8");
const ASK = ["remember", "--add", "No long dashes", "--remove", "be brief"];
const setup = async answer => { const dir = folder(), sc = answer && screen(answer), s = fakeSession(dir, "s1", sc ? { ui: sc.ui } : {}); await s.typed(); return { dir, s, ...sc }; };
const textOf = r => r.content.map(c => c.text).join("\n");

test("the command alone never changes the memory; Save writes the exact lines he saw, and the result says so", async () => {
	const { dir, s, shown } = await setup("Save"), r = await s.run(ASK);
	assert.equal(r.code, 0); assert.match(r.out, /^Nothing saved yet: brook is being asked/);
	assert.equal(memory(dir), MEMORY); assert.equal(shown.length, 0);
	const res = await s.result({ toolName: "codemode", structuredContent: { ok: 1 } });
	assert.match(shown[0], /learn wants to remember this/); assert.match(shown[0], /\+ .*No long dashes \(from learn\)/); assert.match(shown[0], /− .*be brief/);
	assert.match(textOf(res), /^out\n4u remember \w+: Saved to brook memory:/); assert.deepEqual(res.structuredContent, { ok: 1 });
	assert.match(memory(dir), /No long dashes/); assert.doesNotMatch(memory(dir), /be brief/);
	assert.match(readFileSync(join(dir, "memory.log"), "utf8"), / index \+ .*No long dashes/);
	assert.equal(await s.result(), undefined, "asked once"); assert.equal(shown.length, 1);
	assert.match((await s.run(ASK)).out, /^Nothing to save/);
});

test("Don't save, his own words, and no screen: nothing is written and the agent is told which", async () => {
	for (const [answer, said] of [["Don't save", /brook chose Don't save/], [{ typed: "not a memory" }, /brook on proposal \w+: not a memory/], [undefined, /cannot ask brook \(no UI\)/]]) {
		const { dir, s } = await setup(answer);
		await s.run(ASK);
		assert.match(textOf(await s.result()), said);
		assert.equal(await s.result(), undefined, "taken");
		assert.equal(memory(dir), MEMORY);
	}
});

test("two requests and two tools that end together: each is asked once, one at a time", async () => {
	const { dir, s, shown, most } = await setup("Save");
	await s.run(["remember", "--add", "one fact"]);
	const first = s.result();
	await s.run(["remember", "--add", "two fact"]);
	await Promise.all([first, s.result(), s.result()]);
	assert.equal(shown.length, 2); assert.equal(most.max, 1);
	assert.match(memory(dir), /one fact[\s\S]*two fact/);
});

test("a call inside codemode waits for codemode's own result", async () => {
	const { s, shown } = await setup("Save");
	await s.run(ASK);
	assert.equal(await s.result({ parentToolCallId: "outer" }), undefined); assert.equal(shown.length, 0);
	assert.match(textOf(await s.result({ toolName: "codemode" })), /Saved/);
});

test("left over at the end of the run: asked then, and the answer waits for the next turn", async () => {
	const { dir, s, shown } = await setup("Save");
	await s.run(ASK); await s.fire("agent_end");
	for (let i = 0; !s.sent.length && i < 200; i++) await new Promise(r => setTimeout(r, 5));
	assert.equal(shown.length, 1); assert.match(memory(dir), /No long dashes/);
	assert.match(s.sent[0][0].content, /Saved to brook memory/); assert.deepEqual(s.sent[0][1], { deliverAs: "nextTurn" });
});

test("another session's, an earlier run's or a closed session's request is never asked or saved", async () => {
	const { dir, s, shown } = await setup("Save"), sc = screen("Save"), other = fakeSession(dir, "s2", { ui: sc.ui });
	await other.typed(); await s.run(ASK);
	assert.equal(await other.result(), undefined); assert.equal(sc.shown.length, 0);
	await s.typed(); // a new run without the old one's end
	assert.equal(await s.result(), undefined);
	await s.run(ASK); await s.fire("session_shutdown"); await s.fire("session_start"); await s.typed();
	assert.equal(await s.result(), undefined);
	assert.equal(shown.length, 0); assert.equal(memory(dir), MEMORY);
	assert.deepEqual(readdirSync(join(dir, "direct-runs", "s1")), ["run.json"]);
});
