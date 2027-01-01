// @area 4u @speed commit
// @passes-on-base 2027-01-02: the case that needs phi moved to tests/core/joins-with-phi.test.mjs; the rest is as it was
import test from "node:test";
import assert from "node:assert/strict";
import { quietSummary } from "../../plugins/shared/loop-message.ts";
import "../../plugins/foryou/message-kind.ts"; // 4u registers its message kind (brook 12-10 repo split)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// brook 11-18: batches no longer go to 4u, but old 4u history still holds them; they keep folding to one line.
const batch = "[4u: new messages, 2026-10-17 07:00] ▸ marks what the filter thinks matters.\n\n### 新闻群 (source key k)\nFilter: asks brook\nNew:\n▸ [m1] t Oak: chart?\nRead more: lark";
const chat = '[chat reply from session "mango", thread ab12]\n\nDone, chart updated.\n\nReply with chat send…';

test("quiet: automatic inputs to 4u fold to one line; brook's own words never do", () => {
  assert.equal(quietSummary(batch), "New messages, 新闻群, 1 marked");
  assert.equal(quietSummary(chat), "Reply from mango");
  assert.equal(quietSummary("[chat] what do you think about this?"), undefined);
  assert.equal(quietSummary("New messages from Oak, check them"), undefined);
});

test("held batches and urgent lines fold into one quiet line too (phone showed the raw batch)", async () => {
  const held = "[4u: held while you were in a thread with brook — 1 batch since 2026-10-19 11:49]\nSame rules.\n\n[4u: new messages, 2026-10-19 11:49] ▸ marks.\n\n### WeChat: 萧然老师 (source key wechat:x)\nFilter: …";
  assert.equal(quietSummary(held), "Held while you talked, 1 batch, WeChat: 萧然老师");
  assert.equal(quietSummary("[4u: urgent, WeChat 许晴] needs receipt today (full batch held for later)"), "Urgent, WeChat 许晴");
});

// brook 2026-12-10 (repo split, PR 2): "loop-message and inject (the `[4u:` messages: foryou registers a message kind)".
test("the [4u: kind is foryou's registration", async () => {
  const { messageKindOf } = await import("../../plugins/shared/message-kinds.ts");
  assert.equal(messageKindOf(batch)?.label, "4u");
  assert.equal(messageKindOf("[4u: brook tapped Parker]")?.customType, "phi-foryou-input");
  assert.equal(messageKindOf("what's next?"), undefined);
});
