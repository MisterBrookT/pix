// @area foryou @speed commit
// @passes-on-base 2027-01-02: the case that needs phi moved to tests/core/joins-with-phi.test.mjs; the rest is as it was
// brook 2026-12-18 (inspector split): "phi-personal's plugin defaults add only its own parts (Feed tab, the 4u section in
// Info), not a repeat of inspector.tabs." With 4u installed the defaults are the base's Info, Board, Files plus 4u's parts.
import test from "node:test";
import assert from "node:assert/strict";

const { config: part } = await import("../../plugins/foryou/config.ts");

test("4u declares only its own inspector parts", () => {
	assert.deepEqual(part.defaults.inspector.tabs.map(t => [t.name, t.sections]), [["Info", ["foryou"]], ["Feed", ["feed"]]]);
});
