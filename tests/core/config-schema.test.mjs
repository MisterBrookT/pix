// @area health @speed commit
// @passes-on-base 2027-01-02: only checks on phi's own reader are gone; pix has had its own since 25 Dec
// brook 2026-12-06 (handoff "routing + config" PR 2, approved): "One schema for ~/.phi/config.json: strict loading, one
// defaults file in the repo checked against the schema, the docs table generated from the schema, a test per key that
// flips it". Items: 1 knobs are nested typed keys with fixed value sets (no dotted string keys); 2 models are
// {provider, family, version: "newest" | <id>}; 9 an unreadable config.json refuses to start naming the problem (no silent
// "no accounts"); 10 the defaults spread through the code come from the one defaults file.
import "../account/phi-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const H = process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-schema-"));
const root = new URL("../../", import.meta.url).pathname;
const ours = await import("../../plugins/shared/config.ts");


test("strict: wrong values are refused with the path named; a missing key takes the default", () => {
	const bad = (raw, re) => assert.throws(() => ours.parseConfig(raw), re);
	bad({ knobs: { subagents: { closeAfterSeconds: -1 } } }, /knobs\.subagents\.closeAfterSeconds: must be a whole number 0-86400/);
	bad({ knobs: { health: { days: ["Mon", "Mon"] } } }, /knobs\.health\.days: has a repeat/);
	bad({ knobs: { health: { days: ["1-5"] } } }, /knobs\.health\.days\[0\]: must be one of Sun/);
	bad({ models: { main: { provider: "phi-anthropic", family: "opus" } } }, /models\.main\.version: missing/);
	bad({ accounts: [{ label: "a" }] }, /accounts\[0\]\.id: missing/);
	assert.deepEqual(ours.parseConfig({}), ours.configDefaults());
});

test("item 9: at start an unreadable or bad config.json is refused with the problem named, never 'no accounts'", async () => {
	const acc = await import("../../plugins/account/accounts.ts");
	process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-schema-start-")); // a process that never loaded a good file
	const put = v => writeFileSync(join(process.env.PHI_HOME, "config.json"), v === undefined ? "{}" : typeof v === "string" ? v : JSON.stringify(v));
	put("{ not json"); assert.throws(() => acc.inventory(), /config\.json is not valid JSON/);
	assert.match(ours.configProblem(), /not valid JSON/);
	process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-schema-start-"));
	put({ accounts: "x" }); assert.throws(() => acc.inventory(), /config\.json accounts: must be a list/);
	process.env.PHI_HOME = H;
});

test("item 10: defaults spread in code come from the defaults file", async () => {
	assert.deepEqual((await import("../../plugins/account/routing-rule.ts")).ROUTING_DEFAULTS, ours.configDefaults().routing);
});

// Item 4: config.json is hand-edited only; accounts changes go through accounts-cli (a clean edit). No other code writes it.
// brook 12-13 (base inspector PR 3): Settings > Inspector writes `inspector` through writeInspectorTabs (base hub route).
test("item 4: the only code writes of config.json are writeAccounts (accounts-cli, the phone's Remove) and writeInspectorTabs", () => {
	const src = f => readFileSync(root + f, "utf8");
	// setSettingsMoved, setSettingsOnly: the two marks `moved` and `only` in ~/.pix/config.json, set by scripts/own-data.mjs (2026-12-30).
	assert.deepEqual(Object.keys(ours).filter(k => /write|patch|set/i.test(k)), ["setSettingsMoved", "setSettingsOnly", "writeAccounts"]);
	const callers = ["plugins/account/accounts.ts", "plugins/account/accounts-cli.ts"];
	for (const f of callers) assert.match(src(f), /writeAccountList\(/, f);
	const storage = ["plugins/account/store.ts", "plugins/account/native-store.ts", "plugins/account/phi-host.ts", "plugins/shared/config.ts"];
	assert.match(src("plugins/account/phi-host.ts"), /writeAccounts\(list/);
	const others = execSync("git grep -l -E 'writeAccounts|writeAccountList|writeInspectorTabs|configPath\\(' -- 'plugins/*.ts' 'scripts/*.mjs'", { cwd: root, encoding: "utf8" }).trim().split("\n")
		.filter(f => !["plugins/core/config.ts", "plugins/remote/hub/inspector-routes.ts", ...callers, ...storage, "scripts/migrate-config.mjs"].includes(f));
	assert.deepEqual(others, [], "nothing else reaches the file");
});
