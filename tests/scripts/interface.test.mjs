// @area tools @speed commit
// 2026-12-30 (brook: "pix and official pi should run together. pls decouple the two repo"): phi uses pix only through what
// package.json `pixInterface` names, described in docs/interface.md. This is pix's half of the contract, and it runs without phi.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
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

test("a hook goes out and is heard as pix: only; from a sender with both names it is heard once", async () => {
	const { emitHook, onHook } = await import(at("plugins/shared/hooks.ts")), events = createEventBus(), pi = { events }, got = [];
	const off = onHook(pi, "busy:query", bag => { got.push(bag.from); });
	const both = { from: "phi" }; for (const p of ["pix", "phi"]) events.emit(`${p}:busy:query`, both); // how every phi sends (its core/both-names.ts)
	emitHook(pi, "busy:query", { from: "pix" }); assert.deepEqual(got, ["phi", "pix"]);
	off(); emitHook(pi, "busy:query", { from: "later" }); assert.equal(got.length, 2);
	const heard = []; for (const p of ["pix", "phi"]) events.on(`${p}:question:open`, d => { heard.push(p, d); });
	const q = { id: "1" }; emitHook(pi, "question:open", q);
	assert.deepEqual(heard, ["pix", q]); assert.equal(heard[1], q);
	assert.doesNotThrow(() => { emitHook({}, "question:open", q); onHook({}, "question:open", () => {})(); });
});

test("no plugin uses an old phi: event name", () => {
	const own = readdirSync(at("plugins"), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => at("plugins", d.name)); // a linked phi folder is no directory here
	const names = own.flatMap(d => readdirSync(d, { recursive: true, withFileTypes: true })).filter(f => f.isFile() && f.name.endsWith(".ts"))
		.flatMap(f => [...readFileSync(join(f.parentPath, f.name), "utf8").matchAll(/events\??\.(?:on|emit)\??\.?\(\s*["'`](phi:[^"'`]*)|= "(phi:[a-z-]+:[a-z-]+|phi:[a-z]+-[a-z-]+)"/g)].map(m => `${f.name} ${m[1] ?? m[2]}`));
	assert.deepEqual(names, []);
});

test("the document names every hook in plugins/shared/hooks.ts", () => {
	const type = /export type Hook = ([^;]+);/.exec(readFileSync(at("plugins/shared/hooks.ts"), "utf8"))[1];
	for (const [, name] of type.matchAll(/"([^"]+)"/g)) assert.ok(doc.includes(`\`pix:${name}\``), name);
});

test("the account list: read, changed under one lock, every other setting kept; a wrong list or a broken file changes nothing", async () => {
	const { accountList, updateAccountList } = await import(at("plugins/account/api.ts")), home = mkdtempSync(join(tmpdir(), "interface-accounts-")), file = join(home, "config.json");
	const a = { id: "a", label: "A", provider: "claude", configDir: "/x/a" }, b = { id: "b", label: "B", provider: "codex", dir: "/x/b" }, read = () => JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify({ remote: { theirs: 1 }, accounts: [a] }));
	assert.deepEqual(accountList(home), [a]);
	assert.deepEqual(updateAccountList(now => [...now, b], home), [a, b]);
	assert.deepEqual(read(), { remote: { theirs: 1 }, accounts: [a, b] });
	const was = readFileSync(file, "utf8");
	assert.deepEqual(updateAccountList(now => { now.pop(); return undefined; }, home), [a, b]);
	for (const wrong of [[{ label: "no id" }], [a, a], [{ ...a, provider: "other" }]]) assert.throws(() => updateAccountList(() => wrong, home), /accounts/);
	assert.equal(readFileSync(file, "utf8"), was);
	writeFileSync(file, "{ broken");
	assert.throws(() => accountList(home), /config\.json/); assert.throws(() => updateAccountList(() => [], home), /nothing was changed/);
	assert.equal(readFileSync(file, "utf8"), "{ broken");
});

test("two programs change the account list at once: neither change is lost", async () => {
	const { accountList } = await import(at("plugins/account/api.ts")), add = id => new Promise(done => {
		const code = `const { updateAccountList } = await import(${JSON.stringify(at("plugins/account/api.ts"))}); for (let i = 0; i < 10; i++) updateAccountList(now => [...now, { id: "${id}" + i, label: "x", provider: "claude", configDir: "/x/${id}" + i }]);`;
		execFile(process.execPath, ["--input-type=module", "-e", code], (e, _out, err) => done(e ? err : ""));
	});
	assert.deepEqual(await Promise.all([add("p"), add("q"), add("r")]), ["", "", ""]);
	const ids = accountList().map(x => x.id);
	for (const p of ["p", "q", "r"]) for (let i = 0; i < 10; i++) assert.ok(ids.includes(p + i), p + i);
});

test("usage prints each process once, with its average and highest", async () => {
	const { logAdd, closePhiDb } = await import(at("plugins/shared/phidb.ts")), row = (cpu, rss) => ({ pid: 7, name: "kaji", cpu, rss });
	logAdd("proc-usage", row(10, 100)); logAdd("proc-usage", row(30, 300)); closePhiDb();
	const out = execFileSync(process.execPath, [at("scripts/usage.mjs")], { encoding: "utf8" });
	assert.equal(out.match(/ 20\.0%\s+30\.0%\s+200MB\s+300MB\s+2\s+kaji pid 7/g)?.length, 2, out);
});

test("a session's turns: the old folder and pix's own, each once, oldest first; no other event", async () => {
	const home = mkdtempSync(join(tmpdir(), "interface-turns-")), line = (id, ts, event = "turn") => JSON.stringify({ v: 1, id, ts, kind: "session", subject: "s1", event }) + "\n";
	const put = (dir, text) => { mkdirSync(join(home, dir, "session"), { recursive: true }); writeFileSync(join(home, dir, "session/s1.jsonl"), text); };
	put("old", line("a", 1) + line("b", 2) + line("x", 2, "busy")); put(".pix/state/events", line("c", 3) + line("b", 2));
	const code = `const { sessionTurns } = await import(${JSON.stringify(at("plugins/account/api.ts"))}); console.log(JSON.stringify([sessionTurns("s1").map(e => e.id), sessionTurns("nobody")]));`;
	const env = { ...process.env, HOME: home, PHI_HOME: join(home, ".phi"), PIX_HOME: join(home, ".pix") }; delete env.STATE_EVENTS;
	mkdirSync(join(home, ".phi/state"), { recursive: true }); mkdirSync(join(home, ".cache/mlkit"), { recursive: true });
	for (const old of [".phi/state/events", ".cache/mlkit/events"]) symlinkSync(join(home, "old"), join(home, old));
	assert.deepEqual(JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { env, encoding: "utf8" })), [["a", "b", "c"], []]);
});

test("the inspector tabs in package.json are the ones in foryou/config.ts, which a phi from before 2027-01-03 reads", async () => {
	const { inspectorTabs } = JSON.parse(readFileSync(at("package.json"), "utf8")).pixInterface;
	const { config: foryou } = await import("../../plugins/foryou/config.ts");
	assert.deepEqual(inspectorTabs, foryou.defaults.inspector.tabs);
});
