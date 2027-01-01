// @area ui-mac @speed pr
// @passes-on-base the phone's cases are phi's own test now (phi #530); the Mac's case did not change
// @passes-on-base brook 12-03 strip wording update (waits drop the quoted message, Mac row = phone strip); the failing-first check is tests/core/flow-mac-phone-strip.test.mjs
// brook 11-11 (via 4u): "one shared check" for all waits. "The status row shows one line, e.g. 'Waiting on 3 agents,
// phi · check 21:44'." Fixture: 1 subagent, 1 bg job (brook 12-17: chat no longer waits). The Mac row and the phone (iPhone 402, iPad 1180)
// show the same single line with one check time.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.PHI_HOME = mkdtempSync(join(tmpdir(), "phi-clock-scr-"));
const { createJiti } = await import("jiti");
const jiti = createJiti(import.meta.url);
const C = await jiti.import("../../plugins/shared/check-clock.ts");
const { statusText } = await jiti.import("../../plugins/job/index.ts");
const { statusRowText } = await jiti.import("../../plugins/footer/status-text.ts");
const at = (h, m) => new Date(2026, 10, 11, h, m).getTime();
const row = statusRowText(new Map([["phi-background", statusText(1, 1, at(21, 44))], [C.CHECK_STATUS, C.checkStatus(at(21, 44))]]));
const ONE = "1 background job + 1 agent running, check 21:44";

test("Mac TUI status row: one line, one check time (the earliest)", () => assert.equal(row, ONE));
