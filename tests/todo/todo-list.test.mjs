// @area job/subagents @speed commit
// @passes-on-base 2027-01-01: the same checks without phi files; no plugin code changed
// brook 11-08: the todo widget is "1 text", no "#", no "›"/"○" clutter; one mark: "> " active, "✓ " done, none pending.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderTodoList } from "../../plugins/todo/todo-list.ts";
import { planPart } from "../../plugins/todo/plan-state.ts";

const t = (id, text, status = "pending", extra = {}) => ({ id, text, status, ...extra });

// brook 11-10 (update_plan): no nesting; steps are numbered in plan order.
test("plain rows: id then text, one status mark", () => {
	// brook 11-17 step 5: "(after …)" is built once in planPart; the widget draws it as given.
	const lines = renderTodoList(planPart([{ step: "Inspect", status: "completed" }, { step: "Build", status: "in_progress" }, { step: "Ship", status: "pending", after: [2] }]).items, 80);
	assert.deepEqual(lines, ["✓ 1 Inspect", "> 2 Build", "3 Ship (after 2)"]);
	for (const l of lines) assert.doesNotMatch(l, /#|›|○|◌|◐|│|─/);
});

test("nothing open: no widget; long plans keep open rows and say +N more", () => {
	assert.deepEqual(renderTodoList([t("1", "a", "done")], 80), []);
	const many = Array.from({ length: 12 }, (_, i) => t(String(i + 1), "x" + i, i < 2 ? "done" : "pending"));
	const v = renderTodoList(many, 80);
	assert.equal(v.length, 9);
	assert.equal(v[0], "3 x2", "done rows drop first");
	assert.equal(v.at(-1), "+2 more, /todo");
});
