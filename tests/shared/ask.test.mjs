// @area tools @speed commit
// docs/interface.md, "pix asks someone to act": the first answer(promise) made before the handler returns has the job; without one
// pix acts itself; an answer that rejects is told as it is and never followed by a second try.
import assert from "node:assert/strict";
import test from "node:test";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import { ask } from "../../plugins/shared/ask.ts";

const NAME = "pix:session:wake", o = { id: "s1", cwd: "/w", name: "kaji" };

test("nobody answers, or there is no bus: undefined, so the caller acts itself", () => {
	assert.equal(ask({ events: createEventBus() }, "session:wake", o), undefined);
	assert.equal(ask({}, "session:wake", o), undefined);
	assert.equal(ask(undefined, "session:wake", o), undefined);
});

test("the first answer has the job, the second is told no; the fields arrive", async () => {
	const events = createEventBus(), got = [];
	events.on(NAME, q => { got.push([q.id, q.cwd, q.name, q.answer(Promise.resolve("first"))]); });
	events.on(NAME, q => { got.push(q.answer(Promise.resolve("second"))); });
	assert.equal(await ask({ events }, "session:wake", o), "first");
	assert.deepEqual(got, [["s1", "/w", "kaji", true], false]);
});

test("an answer after the handler returned is too late: pix has already begun", async () => {
	const events = createEventBus(); let late;
	events.on(NAME, async q => { await null; late = q.answer(Promise.resolve()); });
	assert.equal(ask({ events }, "session:wake", o), undefined);
	await new Promise(r => setImmediate(r));
	assert.equal(late, false);
});

test("a rejected answer reaches the caller with its own words", async () => {
	const events = createEventBus();
	events.on(NAME, q => { q.answer(Promise.reject(new Error("this session is still running"))); });
	await assert.rejects(ask({ events }, "session:wake", o), /^Error: this session is still running$/);
});
