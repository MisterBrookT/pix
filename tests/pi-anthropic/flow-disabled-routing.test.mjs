// @area models @speed pr
// @passes-on-base 2027-01-02: the page is phi's; this checks the list pix hands it
// Exercise the real Claude transport and the list phi's page gets, not a second routing implementation.
import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeClaudeLogin } from "./fake-claude-login.mjs";
import { createJiti } from "jiti";
import { seed } from "../helpers/phi-state.mjs";
delete process.env.PI_SUBAGENT_PARENT_SESSION; // a subagent caller's parent id would route these requests as that seat (brook 11-20)
const jiti = createJiti(import.meta.url);
const k = await jiti.import("../../plugins/account/accounts.ts");
const { createAnthropicStream } = await jiti.import("../../plugins/pi-anthropic/stream.ts");
const { accountsHub, relay: accountsRelayAllowed } = await jiti.import("../../plugins/account/hub.ts");
const { accountRows } = await jiti.import("../../plugins/account/account-rows.ts");
process.env.PHI_PACKAGES = join(import.meta.dirname, "../..");
const marker = "routing-fixture-ok";
const model = { id: "claude-opus-5-5", name: "Opus", api: "anthropic-messages", provider: "phi-anthropic", baseUrl: "https://example.invalid", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000000, maxTokens: 128000 };
const sse = [
  { type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: marker } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
].map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

/** What phi's Settings page gets: phi runs this command and never imports this package. */
const listed = () => JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, "../../scripts/accounts.mjs"), "list"], { encoding: "utf8", env: process.env }));

let home;
test.beforeEach(t => {
  const oldHome = process.env.PHI_HOME, oldHelm = process.env.PHI_HELM_SESSIONS;
  home = mkdtempSync(join(tmpdir(), "phi-disabled-routing-"));
  process.env.PHI_HOME = home; process.env.PHI_HELM_SESSIONS = join(home, "helm");
  mkdirSync(process.env.PHI_HELM_SESSIONS);
  writeFileSync(join(home, "config.json"), JSON.stringify({ accounts: [
    { id: "mbench", label: "Old team", configDir: fakeClaudeLogin(home, { name: "mbench" }), disabled: true },
    { id: "own", label: "Old personal", configDir: fakeClaudeLogin(home, { name: "own" }), disabled: true },
    { id: "acme-me", label: "acme working", configDir: fakeClaudeLogin(home, { name: "acme-me" }) },
  ] }));
  k.recordUsage("mbench", { left: 99 }); k.recordUsage("own", { left: 99 }); k.recordUsage("acme-me", { left: 10 });
  t.after(() => {
    for (const [key, value] of [["PHI_HOME", oldHome], ["PHI_HELM_SESSIONS", oldHelm]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
});

async function stream() {
  const calls = [], events = [];
  for await (const event of createAnthropicStream()(model, { messages: [{ role: "user", content: "hello", timestamp: 0 }] }, {
    apiKey: "sk-ant-oat01-fake-fixture-not-a-secret", sessionId: "s1",
    fetch: async () => { calls.push("fetch"); return new Response(sse); },
  })) events.push(event);
  return { calls, last: events.at(-1) };
}

test("real Phi transport excludes disabled high-quota accounts and prunes skipped session pin/active", async () => {
  // A legacy pin left in the file (brook 11-09: no per-session pick any more).
  seed(process.env.PHI_HOME, "session-accounts.json", { s1: { pin: "own", active: "mbench" } });
  const { calls, last } = await stream();
  assert.equal(last.type, "done"); assert.deepEqual(calls, ["fetch"]);
  assert.equal(k.sessionAccounts().s1.active, "acme-me");
  assert.equal(k.sessionAccounts().s1.pin, undefined, "disabled session pin is pruned persistently");
});

test("same phone/Mac hub refuses disabled selection and never advertises old active accounts", async () => {
  k.recordAccountUsed("s1", "mbench");
  const refreshes = [], plugin = accountsHub()({ refreshSession: id => refreshes.push(id) });
  for (const id of ["mbench", "own"]) {
    assert.equal(accountRows().find(a => a.id === id), undefined, "retired registrations are absent");
    assert.equal(plugin.route("POST", "/api/sessions/s1/account", async () => ({ account: id })), undefined, "no session account endpoint (brook 11-09)");
  }
  assert.equal(plugin.summary("s1"), undefined); assert.deepEqual(refreshes, []);
  assert.equal(accountsRelayAllowed("/api/sessions/s1/account", "POST"), false);
});

test("the list phi's Settings page gets leaves disabled accounts out", () => {
  const text = JSON.stringify(listed().accounts);
  assert.doesNotMatch(text, /Old team|Old personal/); assert.match(text, /acme working/);
});
