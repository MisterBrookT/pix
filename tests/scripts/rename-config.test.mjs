// @area tools @speed commit
// brook's settings.json and models.yaml are changed by this script at a rename and put back by it: only whole provider names, both ways.
import test from "node:test";
import assert from "node:assert/strict";
import { namesIn, renamed } from "../../scripts/rename-config.mjs";
import { PROVIDERS } from "../../plugins/shared/provider-ids.ts";

const OLD = `# phi-codex was here
plain:
  - phi-anthropic/opus:medium
  - phi-codex/sol:high
one: phi-auto/auto
json: ["phi-codex/astra:high", "my-phi-codex/x", "phi-codex-extra/y", "~/phi-codex/z"]
`;

test("all three names go to the listed one and back; nothing else changes", () => {
	const now = renamed(OLD, "pi");
	assert.deepEqual(namesIn(now), Object.values(PROVIDERS).map(p => p.current).sort());
	assert.equal(now, OLD.replace("- phi-anthropic", "- pi-anthropic").replace("- phi-codex", "- pi-codex").replace(": phi-auto", ": pi-auto").replace('["phi-codex', '["pi-codex'));
	assert.equal(renamed(now, "phi"), OLD); assert.equal(renamed(now, "pi"), now, "a second run changes nothing");
});
