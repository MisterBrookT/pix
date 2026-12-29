// @area tools @speed commit
// agent-config 2026-12-30 (brook approved): "a session's default name is its folder's name. Lead: the session in the nearest
// folder above. Exceptions go in one settings file brook can edit."
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerChat from "../../plugins/chat/index.ts";
import registerSession from "../../plugins/session/index.ts";
import * as chat from "../../plugins/chat/chat.ts";
import { exceptionOf, folderName, leadByFolder } from "../../plugins/shared/folder-names.ts";

/** A work folder, and a config with these exceptions. */
function setup(t, exceptions = []) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "folder-names-"))), was = { PHI_HOME: process.env.PHI_HOME, PHI_CHAT_DIR: process.env.PHI_CHAT_DIR };
	const phi = process.env.PHI_HOME = join(dir, "phi"); process.env.PHI_CHAT_DIR = join(dir, "chat"); mkdirSync(phi);
	writeFileSync(join(phi, "config.json"), JSON.stringify({ knobs: { session: { folderExceptions: exceptions.map(x => ({ ...x, cwd: join(dir, x.cwd) })) } } }));
	t.after(() => { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
	return { dir, at: p => { mkdirSync(join(dir, p), { recursive: true }); return join(dir, p); } };
}
/** A Pi with chat and session in `cwd`; `name` = the session name it already has. */
async function open(cwd, session, name) {
	const on = {}, tools = {}, bus = {}, launched = [], s = { name, tools, launched };
	const events = { on: (e, f) => (bus[e] ??= []).push(f), emit: (e, x) => { for (const f of bus[e] ?? []) f(x); } };
	const pi = { events, on: (e, f) => (on[e] ??= []).push(f), registerTool: x => { tools[x.name] = x; }, registerCommand() {}, registerShortcut() {}, registerMessageRenderer() {}, appendEntry() {}, sendMessage() {},
		getSessionName: () => s.name, setSessionName: n => { s.name = n; } };
	events.on("phi:host:session", q => { Object.assign(q, { start: async o => { launched.push(o); } }); });
	registerChat(pi); registerSession(pi);
	const ctx = { cwd, hasUI: false, mode: "print", ui: { notify() {}, setStatus() {}, setTitle() {} }, sessionManager: { getSessionId: () => session, getEntries: () => [], getBranch: () => [] }, isIdle: () => true };
	for (const f of on.session_start) await f({ reason: "startup" }, ctx);
	s.run = args => tools.session.execute("t", args, undefined, undefined, ctx);
	s.quit = async () => { for (const f of on.session_shutdown) await f({ reason: "quit" }, ctx); };
	return s;
}

test("the default name is the folder's, links followed; an exception names it; a name it has stays", async t => {
	const s = setup(t, [{ cwd: "lessons", name: "learn" }]);
	s.at("mlschedule"); symlinkSync(join(s.dir, "mlschedule"), join(s.dir, "mlinfra"));
	assert.equal(folderName(join(s.dir, "mlinfra")), "mlschedule");
	const got = [];
	for (const [folder, id, has] of [["lessons", "a"], ["web", "c"], ["web", "d", "site"]]) got.push(await open(s.at(folder), id, has));
	assert.deepEqual(got.map(x => x.name), ["learn", "web", "site"]);
	assert.deepEqual(["learn", "web", "site"].map(n => !!chat.board().find(p => p.name === n)?.chosen), [true, false, true], "a name of its own counts as chosen on the board");
	assert.equal(chat.claimName(chat.nameBase(join(s.dir, "lessons")), process.ppid, undefined, "b"), "learn-2", "a second session in one folder gets a number");
	for (const x of got) await x.quit();
});

test("the lead is the session in the nearest folder above; an exception names another; a worker never leads", t => {
	const s = setup(t), row = (name, cwd) => ({ name, session: `id-${name}`, cwd: s.at(cwd) }), home = s.dir;
	const rows = [row("desk", "w"), row("tools", "w/tools"), row("pix", "w/tools/pix"), row("pix-2", "w/tools/pix"), row("ml", "w/models"), row("pix/worker", "w/tools/pix/a")];
	const lead = (cwd, first, list = []) => leadByFolder(join(s.dir, cwd), rows, first, list, home)?.name;
	assert.equal(lead("w/tools/pix"), "tools", "a second session in a folder goes beside the first");
	assert.equal(lead("w/tools/pix/a/b"), "pix");
	assert.equal(lead("w/tools/pix/a/b", "id-pix-2"), "pix-2", "of two in one folder, the one that starts it");
	assert.equal(lead("w/toolsy"), "desk");
	assert.equal(lead("elsewhere"), undefined);
	const ex = [{ cwd: "~/w/shop/api", lead: "ml" }, { cwd: "~/w/shop/api", name: "k" }, { lead: "ml" }];
	assert.equal(lead("w/shop/api", undefined, ex), "ml");
	assert.equal(lead("w/shop/api", undefined, [{ cwd: "~/w/shop/api", lead: "gone" }]), "desk", "a lead that is not there");
	assert.deepEqual(exceptionOf(join(s.dir, "w/shop/api"), ex, home), { name: "k", lead: "ml" });
});

test("session start: no name takes the folder's, and the parent is the lead by folder, not the starter", async t => {
	const s = setup(t, [{ cwd: "w/tools/video", name: "studio" }]);
	const tools = await open(s.at("w/tools"), "id-tools"), pix = await open(s.at("w/tools/pix"), "id-pix");
	const parent = async (from, args) => { await from.run({ action: "start", brief: "x", ...args }); const l = from.launched.at(-1); return [l.name, l.parent]; };
	assert.deepEqual(await parent(tools, { cwd: s.at("w/tools/video") }), ["studio", "id-tools"]);
	assert.deepEqual(await parent(pix, { cwd: s.at("w/tools/pix"), name: "probe" }), ["probe", "id-tools"]);
	assert.deepEqual(await parent(pix, { cwd: s.at("w/tools/pix/docs") }), ["docs", "id-pix"]);
	await assert.rejects(pix.run({ action: "start", brief: "x", cwd: s.at("w/tools/phi") }), /outside pix's folder/);
	await tools.quit(); await pix.quit();
});
