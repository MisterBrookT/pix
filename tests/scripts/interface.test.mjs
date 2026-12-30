// @area tools @speed commit
// 2026-12-30 (brook: "pix and official pi should run together. pls decouple the two repo"): phi uses pix only through what
// package.json `pixInterface` names, described in docs/interface.md. This is pix's half of the contract, and it runs without phi.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { scratch } from "../account/accounts-scratch.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url)), at = (...p) => join(root, ...p);
const { version, parts, commands } = JSON.parse(readFileSync(at("package.json"), "utf8")).pixInterface ?? {};
const doc = existsSync(at("docs/interface.md")) ? readFileSync(at("docs/interface.md"), "utf8") : "";

test("the version is a whole number, and the document is about that version", () => {
	assert.equal(version, 1);
	assert.match(doc, new RegExp(`^# The pix interface, version ${version}$`, "m"));
});

test("every hub.ts and web.ts is named, and nothing that is not there", () => {
	const real = Object.fromEntries(readdirSync(at("plugins")).sort().map(n => [n, ["hub", "web"].filter(k => existsSync(at("plugins", n, `${k}.ts`)))]).filter(([, k]) => k.length));
	assert.deepEqual(parts, real);
	for (const name of Object.keys(real)) assert.ok(doc.includes(`\`${name}\``), `docs/interface.md does not name ${name}`);
});

test("each part has the exports phi loads", async () => {
	const jiti = createJiti(import.meta.url);
	for (const [name, kinds] of Object.entries(parts)) for (const kind of kinds) {
		const part = await jiti.import(at("plugins", name, `${kind}.ts`));
		if (kind === "hub") {
			assert.equal(typeof part.hub, "function", name);
			for (const k of ["relay", "job"]) if (part[k] !== undefined) assert.equal(typeof part[k], "function", `${name} ${k}`);
			continue;
		}
		for (const list of [part.web.css, part.web.js]) for (const piece of list) for (const k of ["feature", "file", "after", "text"]) assert.equal(typeof piece[k], "string", `${name} ${k}`);
	}
});

test("the named commands are there and documented", () => {
	assert.deepEqual(commands, ["accounts", "model-roles"]);
	for (const c of commands) { assert.ok(existsSync(at("scripts", `${c}.mjs`)), c); assert.ok(doc.includes(`scripts/${c}.mjs`), c); }
});

test("accounts: list and facts have the promised fields; a refusal is exit 2 with only the error", t => {
	const s = scratch(t); s.save([s.claude("a"), s.codex]);
	const list = s.run("list"), facts = s.run("facts"), no = s.run("nonsense");
	assert.deepEqual([list.code, facts.code, no.code], [0, 0, 2]);
	for (const k of ["accounts", "providers", "add"]) assert.ok(Array.isArray(list.body[k]), k);
	assert.deepEqual(Object.keys(facts.body.accounts).slice(0, 2), ["a", "cx"]);
	for (const f of Object.values(facts.body.accounts)) { assert.equal(typeof f.provider, "string"); assert.match(f.state, /^(ok|unknown|signedOut|wrongEmail|needsOwnFolder)$/); assert.ok(Array.isArray(f.windows)); }
	assert.deepEqual(Object.keys(no.body), ["error"]);
});
