// @area job/subagents @speed commit
// @passes-on-base 2027-01-01: checks moved here from flow-ghost-truth, flow-keep-open and flow-one-count-props; no plugin code changed
// The two places in phi that count pix's helper rows: `phi doctor` (rows against live runs) and the session list
// ("2 workers running"). They need a phi checkout; the rows themselves are tested without one (flow-ghost-truth,
// flow-keep-open and flow-one-count-props, where these cases come from).
import assert from "node:assert/strict";
import test from "node:test";
import { liveActivity } from "../../plugins/core/live-line.ts";
import { phoneRows } from "../../plugins/subagents/subagent-widget.ts";
import { subagentConsistency } from "../../scripts/doctor.mjs";

test("doctor: mismatch when the UI and the truth differ, OK when they match", () => {
	assert.equal(subagentConsistency("4u", ["a", "b"], { rows: 2, shown: true }).ok, true);
	const ghost = subagentConsistency("4u", ["a", "b"], { rows: 2, shown: false });
	assert.equal(ghost.ok, false); assert.match(ghost.msg, /4u.*2 live.*not drawn/);
	const missing = subagentConsistency("4u", ["a", "b"], { rows: 1, shown: true });
	assert.equal(missing.ok, false); assert.match(missing.msg, /4u.*2 live.*1 shown/);
	const dead = subagentConsistency("4u", [], { rows: 1, shown: true });
	assert.equal(dead.ok, false); assert.match(dead.msg, /0 live.*1 shown/);
	assert.equal(subagentConsistency("4u", [], { rows: 0 }).ok, true);
});

test("session list: it says as many workers as the rows that run", () => {
	const job = (asyncId, status) => ({ asyncId, mode: "single", status, startedAt: 1, updatedAt: 2, steps: [{ agent: "worker", status }] });
	const said = (...status) => liveActivity({ busy: false, screen: [{ kind: "subagents", subagents: phoneRows(status.map((s, i) => job(`s${i}`, s)), 1000) }] });
	assert.equal(said("running", "complete", "queued"), "2 workers running");
	assert.equal(said("running", "failed"), "1 worker running");
	assert.equal(said("complete", "stopped"), "");
});
