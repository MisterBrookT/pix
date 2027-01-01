// @area tools @speed pr
// @passes-on-base 2027-01-02: the last case of core/tool-discovery, with Pi's own on/off; phi tests finding a hidden tool and /tool (phi #533, flow-tool-discovery)
// A tool's guidance is in the system prompt only while the tool is on, and nobody else's line is rewritten.
import test from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { withPhiToolGuidance } from "../../plugins/shared/tool-guidance.ts";
import { piSession, say } from "../helpers/pi-session.mjs";

test("tool-owned guidance follows activation without rewriting unrelated instructions", async t => {
	const personal = "Use lsp_diagnostics when files need diagnostics; preserve this exact external instruction.";
	const tool = name => ({ name, label: name, description: "Fixture", parameters: Type.Object({}), async execute() { return { content: [], details: {} }; } });
	const definition = withPhiToolGuidance(tool("lsp_diagnostics")), guideline = definition.promptGuidelines[0];
	let api;
	const h = await piSession(t, () => say("done"), { tools: ["bash", "lsp_diagnostics", "external_rule"], extensions: [pi => { api = pi; pi.registerTool(definition); pi.registerTool({ ...tool("external_rule"), promptGuidelines: [personal] }); }] });
	for (const on of [false, true, false]) {
		api.setActiveTools(["bash", "external_rule", ...(on ? ["lsp_diagnostics"] : [])]);
		await h.session.prompt("Continue");
		const prompt = h.requests.at(-1).systemPrompt;
		assert.equal(prompt.includes(guideline), on, on ? "on: its guidance is there" : "off: it is gone"); assert.ok(prompt.includes(personal));
	}
	assert.deepEqual(h.extensionErrors, []);
});
