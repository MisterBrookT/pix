// @area tools @speed pr
// @passes-on-base 2027-01-02: only cases taken out: phi tests its tool discovery itself (phi #533, flow-tool-discovery); this one needs pix's tool-guidance
import test from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import registerCapabilities from "../../plugins/core/capabilities.ts";
import registerTool from "../../plugins/core/tool.ts";
import { createCodemodeExtension, createToolSearchExtension } from "@earendil-works/pi-coding-agent";
import { withSpecialistExposure } from "../../plugins/core/tool-discovery.ts";
import { withPhiToolGuidance } from "../../plugins/shared/tool-guidance.ts";
import { piSession, call, say } from "../helpers/pi-session.mjs";

const settings = () => {
  const overrides = {};
  return { read: () => ({ ...overrides }), update: changes => {
    for (const [name, value] of Object.entries(changes)) {
      if (value === undefined) delete overrides[name]; else overrides[name] = value;
    }
    return { ...overrides };
  } };
};
const specialist = pi => pi.registerTool(withSpecialistExposure({
  name: "computer", label: "Computer", description: "Browser and desktop interaction",
  promptSnippet: "SPECIALIST_GUIDANCE_SENTINEL",
  parameters: Type.Object({}),
  async execute() { return { content: [{ type: "text", text: "Specialist called" }], details: {} }; },
}));
// The CLI loads tool_search as a built-in extension; SDK sessions add it themselves.
const extensions = choices => [createToolSearchExtension(), pi => registerCapabilities(pi, choices), specialist, pi => registerTool(pi, choices)];
const tools = ["bash", "job", "tool_search", "computer"];

test("tool-owned guidance follows activation without rewriting unrelated instructions", async t => {
  const choices = settings();
  const personal = "Use lsp_diagnostics when files need diagnostics; preserve this exact external instruction.";
  const definition = withSpecialistExposure(withPhiToolGuidance({ name: "lsp_diagnostics", label: "Diagnostics", description: "Fixture", parameters: Type.Object({}), async execute() { return { content: [], details: {} }; } }));
  const h = await piSession(t, ({ index }) => index === 0 ? call("tool_search", { query: "lsp_diagnostics" }) : say("done"), {
    extensions: [...extensions(choices), pi => {
      pi.registerTool(definition);
      pi.registerTool({ name: "external_rule", label: "External", description: "Fixture", parameters: Type.Object({}), promptGuidelines: [personal], async execute() { return { content: [], details: {} }; } });
    }], tools: [...tools, "lsp_diagnostics", "external_rule"],
  });
  await h.session.prompt("Find diagnostics");
  const guideline = definition.promptGuidelines[0];
  assert.ok(!h.requests[0].systemPrompt.includes(guideline));
  assert.ok(h.requests[1].systemPrompt.includes(guideline));
  await h.session.prompt("/tool lsp_diagnostics off");
  await h.session.prompt("Continue");
  assert.ok(!h.requests.at(-1).systemPrompt.includes(guideline));
  for (const request of h.requests) assert.ok(request.systemPrompt.includes(personal));
  assert.deepEqual(h.extensionErrors, []);
});
