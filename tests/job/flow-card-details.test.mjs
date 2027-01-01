// @area job/subagents @speed pr
// @passes-on-base 2027-01-02: moved from tests/remote/flow-remote.test.mjs, which needed phi for its other case
import assert from "node:assert/strict";
import test from "node:test";
import registerBackground from "../../plugins/job/index.ts";
import { call, piSession, say } from "../helpers/pi-session.mjs";

test("phone-only background card details never enter the model context", async (t) => {
  const h = await piSession(t, ({ index }) => index === 0
    ? call("job", { action: "start", command: "printf 'card-output-marker\\n'" }, "bg")
    : say("ok"), { tools: ["job"], extensions: [registerBackground] });
  await h.session.prompt("run it");
  await h.until(() => h.requests.some(r => JSON.stringify(r.messages).includes("Job 1: completed")));
  await h.session.agent.waitForIdle();
  const sent = JSON.stringify(h.requests.map(r => r.messages));
  const entry = h.session.sessionManager.getBranch().find(e => e.type === "custom_message" && e.customType === "phi-background");
  assert.equal(entry.details.truncated, false, "the phone card still receives structured details");
  assert.doesNotMatch(sent, /"truncated"|"fullOutputPath"/, "phone card fields stay out of model context");
  const completion = h.requests.at(-1).messages.find(m => JSON.stringify(m).includes("Job 1: completed"));
  assert.equal(completion.details, undefined, "the completion message reaches the model as text only");
});
