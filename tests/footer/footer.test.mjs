// @area ui-mac @speed commit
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
