// @area tools @speed commit
// 2026-12-30 (brook: "pix and official pi should run together. pls decouple the two repo"): phi uses pix only through what
// package.json `pixInterface` names, described in docs/interface.md. This is pix's half of the contract, and it runs without phi.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import { scratch } from "../account/accounts-scratch.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url)), at = (...p) => join(root, ...p);
const { version, parts, commands, api } = JSON.parse(readFileSync(at("package.json"), "utf8")).pixInterface ?? {};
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

test("the functions phi calls are the named ones, each documented", async () => {
	const jiti = createJiti(import.meta.url), real = {};
	for (const n of readdirSync(at("plugins")).sort()) if (existsSync(at("plugins", n, "api.ts"))) real[n] = Object.keys(await jiti.import(at("plugins", n, "api.ts"))).sort();
	assert.deepEqual(api, real);
	for (const [n, fns] of Object.entries(real)) for (const f of fns) assert.ok(doc.includes(`\`${f}(`), `docs/interface.md does not name ${n} ${f}`);
});

test("session parents, fast fallbacks and text search: what is written is read back; no index is undefined", async () => {
	const home = mkdtempSync(join(tmpdir(), "interface-")), was = process.env.PHI_HISTORY_DB; delete process.env.PHI_HISTORY_DB;
	try {
		const [session, fast, history, store] = await Promise.all(["session/api", "fast-mode/api", "history/api", "shared/index-db"].map(f => import(at("plugins", `${f}.ts`))));
		assert.deepEqual(session.sessionParents(home), { parents: {}, times: {} });
		session.updateSessionParents(now => ({ parents: { ...now.parents, a: "lead" }, times: { a: 5 } }), home);
		session.updateSessionParents(now => { now.parents.a = "lost"; return undefined; }, home);
		session.updateSessionParents(now => ({ parents: { ...now.parents, b: "" }, times: now.times }), home);
		assert.throws(() => session.updateSessionParents(() => { throw new Error("no"); }, home), /no/);
		assert.deepEqual(session.sessionParents(home), { parents: { a: "lead", b: "" }, times: { a: 5 } });
		fast.setFastFallbacks(["anthropic/x"], home); assert.deepEqual(fast.fastFallbacks(home), ["anthropic/x"]);
		assert.equal(history.searchText("hello", home), undefined);
		const d = store.openIndex(join(home, "history.db"), db => db.exec(`CREATE TABLE files(path TEXT PRIMARY KEY, session TEXT, name TEXT);
			CREATE TABLE docs(file TEXT, at TEXT, role TEXT, text TEXT); CREATE VIRTUAL TABLE fts USING fts5(text, content='docs', tokenize='trigram');`));
		d.exec("INSERT INTO files VALUES('f1','s1','one'); INSERT INTO docs VALUES('f1','2026-12-30','user','we said hello world'),('f1','2026-12-30','user','hello again'); INSERT INTO fts(fts) VALUES('rebuild')"); d.close();
		assert.deepEqual(history.searchText('hello "world"', home), [{ file: "f1", session: "s1", name: "one", at: "2026-12-30", role: "user", snippet: "we said hello world" }]);
		assert.deepEqual([history.searchText("again nothing", home).length, history.searchText("he", home).length], [1, 0]);
	} finally { if (was !== undefined) process.env.PHI_HISTORY_DB = was; }
});

test("a hook works with any mix of old and new names, and each object is handled once", async () => {
	const { emitHook, onHook } = await import(at("plugins/shared/hooks.ts")), events = createEventBus(), pi = { events }, got = [];
	const off = onHook(pi, "busy:query", bag => { got.push(bag.from); });
	events.emit("phi:busy:query", { from: "old" }); events.emit("pix:busy:query", { from: "new" }); emitHook(pi, "busy:query", { from: "both" });
	assert.deepEqual(got, ["old", "new", "both"]);
	off(); emitHook(pi, "busy:query", { from: "later" }); assert.equal(got.length, 3);
	const heard = []; for (const p of ["pix", "phi"]) events.on(`${p}:question:open`, d => { heard.push(p, d); });
	const q = { id: "1" }; emitHook(pi, "question:open", q);
	assert.deepEqual(heard, ["pix", q, "phi", q]); assert.equal(heard[1], heard[3]);
	assert.doesNotThrow(() => { emitHook({}, "question:open", q); onHook({}, "question:open", () => {})(); });
});

test("the document names every hook in plugins/shared/hooks.ts", () => {
	const type = /export type Hook = ([^;]+);/.exec(readFileSync(at("plugins/shared/hooks.ts"), "utf8"))[1];
	for (const [, name] of type.matchAll(/"([^"]+)"/g)) assert.ok(doc.includes(`\`pix:${name}\``), name);
});
