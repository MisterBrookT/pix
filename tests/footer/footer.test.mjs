// @area ui-mac @speed commit
// @passes-on-base 2027-01-01: the same checks without phi files; no plugin code changed
import test from "node:test";
import assert from "node:assert/strict";
import { defaultFooterOptions, formatTokens } from "../../plugins/footer/footer.ts";

test("footer defaults favor useful operational metrics over cost", () => {
  assert.equal(defaultFooterOptions.cacheHit, true);
  assert.equal(defaultFooterOptions.cost, false);
});

test("footer formats token counts", () => {
  assert.equal(formatTokens(2100), "2.1k");
  assert.equal(formatTokens(156000), "156k");
});
