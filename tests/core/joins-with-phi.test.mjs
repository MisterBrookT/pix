// @area core @speed commit
// @passes-on-base 2027-01-02: cases moved here, the last from subagents/doctor-count and core/display-only, from files that needed phi only for them; the checks are the same, no plugin code changed
// Where one part of pix meets one part of phi, with the real code of both. Everything else about these parts is tested without phi,
// in the file each case names. A case goes when phi checks the same from its side (APART-PLAN, step 3).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const plugins = join(dirname(fileURLToPath(import.meta.url)), "../../plugins"), j = createJiti(import.meta.url);
process.env.PHI_PACKAGES = join(plugins, "..");
const { format } = await j.import("../../plugins/chat/index.ts");
await j.import("../../plugins/foryou/message-kind.ts"); // 4u registers its message kind
const { remoteMessages } = await j.import("../../plugins/remote/session/remote-state.ts");

// agents/run.test.mjs; brook 2026-12-04: "⌘⇧F opens the Feed (shortcut conflict) ... Add a test that fails if two actions share a shortcut."
// brook 2026-12-13: "4u Feed key: ⌘⇧O -> ⌘⇧E". On a Mac and an iPad keyboard, fallbacks included.
test("keys: 4u's Feed is ⌘⇧E, Run workflow… joins after phi's table, and nothing clashes", async () => {
	const keymap = (await import("../../plugins/remote/web/core/js/14-keymap.ts")).default, run = (await import("../../plugins/agents/web/run-workflow.ts")).default;
	const feed = "keyAdd('inspector',['feed','Feed','The 4u feed (the inspector Feed tab)','global',['Meta+Shift+KeyE'],1]);";
	assert.ok((await import("../../plugins/foryou/web/js/02b-foryou-hooks.ts")).default.includes(feed), "the same row as the plugin's");
	const doc = { documentElement: { classList: { contains: c => c === "is-mac-app" }, dataset: {} }, activeElement: null };
	const k = new Function("localStorage", "addEventListener", "document", "navigator", "window", `${keymap}${feed}\nreturn {KEYMAP,keyMatch,keyConflicts,keyRun,keyAdd};`)({}, undefined, doc, { userAgent: "Macintosh", maxTouchPoints: 0 }, { parent: null });
	new Function("keyAdd", "keyRun", "document", "api", "current", "paletteOpen", "composerStatus", run)(k.keyAdd, k.keyRun, doc, null, null, null, null);
	assert.ok(k.KEYMAP.some(x => x.id === "runWorkflow" && x.label === "Run workflow…" && x.scope === "global")); assert.deepEqual(k.keyConflicts(), []);
	const ev = o => ({ ctrlKey: false, altKey: false, metaKey: true, shiftKey: true, code: "", key: "", keyCode: 0, ...o });
	assert.equal(k.keyMatch(ev({ code: "KeyE", key: "E" }), "global"), "feed"); assert.equal(k.keyMatch(ev({ key: "e" }), "global"), "feed", "iPadOS may leave code empty");
});

// chat/index.test.mjs
test("phone: the same message is one card (msgcard chat): sender on top, markdown body, boilerplate only with Ctrl+O", () => {
	const note = { id: "55a46519", from: "for-you", at: 0, text: "brook OK'd: retire Kestrel dev on 3300.\nThen point the pin at 3301 and tell news-infra.\nThird line." };
	const out = remoteMessages([{ role: "custom", customType: "phi-chat", display: true, details: note, content: format(note), timestamp: 1 }]);
	assert.equal(out.length, 1);
	const h = out[0].html;
	assert.match(h, /^<div class="msgcard mc-chat"><div class="mc-head"><b>for-you<\/b><\/div><div class="mc-body rich">/);
	assert.match(h, /Then point the pin at 3301[\s\S]*Third line/, "the full text");
	assert.doesNotMatch(h, /\[chat from/, "no raw header");
	assert.match(h, /<div class="mc-extra">\(reply: chat send/, "the reply boilerplate sits in the hidden extra");
	assert.equal((h.match(/brook OK/g) || []).length, 1, "the message shows once");
});

// foryou/flow-quiet.test.mjs
test("quiet: the phone shows automatic inputs as one card (brook 11-05: 4u batch tinted card, session note as a chat card), and hides a bare No change. reply", () => {
	const batch = "[4u: new messages, 2026-10-17 07:00] ▸ marks what the filter thinks matters.\n\n### 新闻群 (source key k)\nFilter: asks brook\nNew:\n▸ [m1] t Oak: chart?\nRead more: lark";
	const chat = '[chat reply from session "mango", thread ab12]\n\nDone, chart updated.\n\nReply with chat send…';
	const out = remoteMessages([
		{ role: "user", content: batch, timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "No change." }], timestamp: 2 },
		{ role: "custom", customType: "phi-chat", display: true, content: chat, timestamp: 3 },
		{ role: "assistant", content: [{ type: "text", text: "1 new: Oak wants the chart (card)." }], timestamp: 4 },
		{ role: "user", content: "what's next?", timestamp: 5 },
	]);
	assert.deepEqual(out.map(m => m.role), ["system", "system", "assistant", "user"]);
	assert.match(out[0].html, /^<div class="msgcard mc-foryou"><div class="mc-head"><b>4u<\/b><small>New messages, 新闻群, 1 marked<\/small>/);
	assert.doesNotMatch(out[0].html, /\[4u:/, "no raw header");
	assert.match(out[1].html, /<summary>Reply from mango<\/summary>/, "a chat note without details keeps the quiet form; the phone draws it as a chat card (remote-card-family)");
	assert.equal(out[2].text, "1 new: Oak wants the chart (card).");
	assert.equal(out[3].text, "what's next?");
});

// brook 2026-12-10 (repo split, PR 2): "loop-message and inject (the `[4u:` messages: foryou registers a message kind)".
test("phi's message code names no 4u", () => {
	for (const f of ["core/loop-message.ts", "core/inject.ts", "remote/index.ts", "remote/session/remote-state.ts"]) assert.doesNotMatch(readFileSync(join(plugins, f), "utf8"), /\[4u:|"4u"|FORYOU_INPUT/, f);
});

// core/flow-talk-queue.test.mjs: phi's sender asks the message kind what waits
test("a 4u tap or review (not a new-message batch) goes straight in during talk mode; a batch waits", async () => {
	const T = await j.import("../../plugins/shared/talk.ts"), { injector } = await j.import("../../plugins/core/inject.ts"), { FORYOU_INPUT } = await j.import("../../plugins/foryou/message-kind.ts");
	const sent = [], pi = { registerMessageRenderer() {}, sendMessage: (m, o) => sent.push(m) };
	T.setTalk(true);
	injector(pi, FORYOU_INPUT)({ kind: "4u", summary: "tap", text: "[4u: brook tapped Parker]" });
	assert.equal(sent.length, 1); assert.equal(T.talkQueued(), 0);
	injector(pi, FORYOU_INPUT)({ kind: "4u", summary: "new messages: Parker", text: "[4u: new messages, 2025-11-11 10:00] Parker: demo Thursday?" }, { triggerTurn: true });
	assert.equal(sent.length, 1, "a batch waits"); assert.equal(T.talkQueued(), 1);
	T.setTalk(false);
});

// core/flow-injections-visible.test.mjs; brook 12-04: on the phone an injection is the same block as every custom message: Pi's "[kind]" box text, full on tap.
test("an injection from phi's sender and from pix's is the same message, and one block on the phone", async () => {
	const { CustomMessageComponent, initTheme } = await import("@earendil-works/pi-coding-agent"), shown = await j.import("../../plugins/core/shown-renderers.ts");
	initTheme(); shown.recordMessageBox(CustomMessageComponent); // a session hands Pi's message box over (phi #483)
	const phis = await j.import("../../plugins/core/inject.ts"), ours = await j.import("../../plugins/shared/injection.ts");
	const input = { kind: "todo reminder", summary: "plan unchanged 3 turns", text: "[CURRENT TODO STATE]\nPlan unchanged" };
	assert.deepEqual(ours.injectionMessage("phi-todo-state", input), phis.injectionMessage("phi-todo-state", input));
	phis.injector({ registerMessageRenderer() {}, sendMessage() {} }, "phi-todo-state");
	const [m] = remoteMessages([{ role: "custom", timestamp: 1, ...ours.injectionMessage("phi-todo-state", input) }]);
	assert.equal(m.html, undefined, "no <details class=inject> line");
	assert.match(m.block.preview, /^\[todo reminder\]\n\nplan unchanged 3 turns/); assert.match(m.block.full, /\[CURRENT TODO STATE\]\nPlan unchanged/);
});
test("phi hands 4u's input to its sender, and sends no hidden context", () => {
	assert.match(readFileSync(join(plugins, "remote/index.ts"), "utf8"), /injectKind\(content, /);
	for (const part of ["core", "remote"]) for (const f of readdirSync(join(plugins, part), { recursive: true })) {
		if (!f.endsWith(".ts") || /remote-web|vendor/.test(f) || join(part, f) === "core/inject.ts") continue;
		const src = readFileSync(join(plugins, part, f), "utf8");
		assert.doesNotMatch(src, /display:\s*false/, f); assert.doesNotMatch(src, /sendUserMessage\([^)]{0,120}\[(CURRENT|4u:)|sendMessage\(\{[^}]{0,300}\[CURRENT /, f);
	}
});

// core/flow-mac-phone-strip.test.mjs
test("the phone page's strip says the same as the Mac strip", async () => {
	const { stripParts } = await j.import("../../plugins/shared/strip-line.ts"), phone = await j.import("../../plugins/core/strip-line.ts"); // the copy phi's page embeds
	const { default: strip36d } = await j.import("../../plugins/remote/web/features/workspace/js/36d-strip.ts");
	const status = "Waiting on phi (PR 1), 1 background job running, next check 14:36";
	for (const n of [{}, { status }, { helpers: 1, questions: 1, jobs: 1, status }, { helpers: 2, questions: 3, jobs: 4, status, extra: [["foryou", "2 4u"]], todo: { done: 1, total: 3 } }])
		assert.deepEqual(stripParts(n), phone.stripParts(n));
	assert.ok(strip36d.includes("function stripParts(n)"), "36d-strip embeds core stripParts");
	assert.ok(strip36d.includes("wsWorkLine(c){return stripParts(wsCounts(c))}"));
});

// terminal-support/program-status.test.mjs; brook 11-09: "can we solve this inconsistency?": Otty's sidebar said "2 workers running" for a
// session while the hub's list had no live line at all. One state per session, the same words in both.
test("Otty's tab and the session list say the same: busy, a worker, a wait", async () => {
	const { formatProgramStatus } = await import("@earendil-works/pi-tui"), { ownProgramStatus } = await j.import("../../plugins/terminal-support/program-status.ts");
	const { liveActivity } = await j.import("../../plugins/core/live-line.ts"), { liveSession } = await j.import("../../plugins/core/live-session.ts"), { screenRows, statusPart } = await j.import("../../plugins/core/screen-state.ts");
	for (const [want, tab, { busy = false, status, subagents = [] }] of [["Thinking...", { busy: true }, { busy: true }], ["1 worker running", { busy: false, workers: 1 }, { subagents: [{ agent: "worker", task: "split core.py", startedAt: 0, running: true }] }],
		["Waiting on phi", { busy: false, wait: "Waiting on phi" }, { status: "Waiting on phi" }]]) {
		const out = []; ownProgramStatus({ setProgramStatus: x => out.push(formatProgramStatus(x)) }).report(tab);
		assert.equal(Buffer.from(/:msg=([^\x1b:]+)/.exec(out.at(-1))[1], "base64").toString(), want, "Otty");
		assert.equal(liveActivity(liveSession({ busy, screen: screenRows({ status: statusPart(status, busy), subagents }), footer: status ? { status } : {}, subagents })), want, "the list");
	}
});

// subagents/flow-ghost-truth, flow-keep-open, flow-one-count-props: the rows themselves
test("session list: it says as many workers as the rows that run", async () => {
	const { liveActivity } = await j.import("../../plugins/core/live-line.ts"), { phoneRows } = await j.import("../../plugins/subagents/subagent-widget.ts");
	const job = (asyncId, status) => ({ asyncId, mode: "single", status, startedAt: 1, updatedAt: 2, steps: [{ agent: "worker", status }] });
	const said = (...status) => liveActivity({ busy: false, screen: [{ kind: "subagents", subagents: phoneRows(status.map((s, i) => job(`s${i}`, s)), 1000) }] });
	assert.equal(said("running", "complete", "queued"), "2 workers running");
	assert.equal(said("running", "failed"), "1 worker running");
	assert.equal(said("complete", "stopped"), "");
});

// core/display-only: health's filter and tag
test("only brook sees it: every type on phi's list is dropped by health from the model request, and the phone marks it", async () => {
	const { DISPLAY_ONLY } = await j.import("../../plugins/core/display-only.ts"), { remoteMessages } = await j.import("../../plugins/remote/session/remote-state.ts"), { default: health } = await j.import("../../plugins/health/index.ts"), { createEventBus } = await import("@earendil-works/pi-coding-agent");
	const on = {}, custom = t => ({ role: "custom", customType: t, content: "secret", display: true, timestamp: 1 });
	health({ events: createEventBus(), on: (e, f) => { on[e] = f; }, sendMessage() {}, getSessionName: () => "s", registerMessageRenderer() {} }, { now: () => new Date(2026, 10, 9, 12), config: () => ({ evening: ["18:00", "07:00"] }), log() {} });
	assert.ok(DISPLAY_ONLY.includes("phi-health"));
	assert.deepEqual(on.context({ messages: [...DISPLAY_ONLY, "phi-chat"].map(custom) }).messages.map(m => m.customType), ["phi-chat"]);
	const [only, agent] = remoteMessages([custom("phi-health"), custom("phi-watchdog")]);
	assert.equal(only.onlyYou, true); assert.match(only.html, /only you/); assert.ok(!agent.onlyYou);
});

// foryou/inspector-parts.test.mjs; brook 2026-12-18 (inspector split)
test("with 4u: Info gains foryou, Feed comes after Info, Board, Files; nothing repeats", async () => {
	const { configDefaults } = await import("../../plugins/core/config.ts");
	assert.deepEqual(configDefaults().inspector.tabs.map(t => [t.name, t.sections]),
		[["Info", ["info", "helpers", "cron", "todo", "outputs", "foryou"]], ["Board", ["board"]], ["Files", ["files"]], ["Feed", ["feed"]]]);
});

// brook 2026-12-09 (refactor phase 2b): a plugin's web.ts exports its pieces; the base names no personal plugin, and switching
// foryou off in features.json leaves its pieces out.
test("the page has 4u's pieces, and not with 4u off; phi's page names none", async () => {
	const web = join(plugins, "remote/web"), features = JSON.parse(readFileSync(join(web, "features.json"), "utf8"));
	assert.doesNotMatch(readFileSync(join(web, "pieces.ts"), "utf8"), /foryou/); assert.equal(readdirSync(join(web, "features")).includes("foryou"), false);
	const own = (await import("../../plugins/foryou/web.ts")).web, { buildPage } = await import("../../plugins/remote/web/build.ts"), off = buildPage({ ...features, foryou: false }), on = buildPage();
	for (const p of [...own.css, ...own.js]) { assert.ok(on.includes(p.text), p.file); assert.ok(!off.includes(p.text), p.file); }
});

// question/index.test.mjs
test("a question's context reaches the phone, per tab", async () => {
	const { askedList } = await import("../../plugins/question/index.ts"), { multiQuestions } = await import("../../plugins/remote/hub/remote-hub.ts");
	const qs = askedList({ questions: [{ header: "A", question: "a?", context: "Why A", options: [{ label: "x" }] }, { header: "B", question: "b?", context: "Why B", options: [{ label: "y" }] }] });
	assert.equal(multiQuestions(qs).questions[1].context, "Why B");
});

// health/prompt-recap.test.mjs
test("health reads the release records phi writes, and says the same as phi", async () => {
  const phi = await import("../../scripts/release-status.ts"), { releaseStatus } = await import("../../plugins/shared/release-status.ts");
  const home = mkdtempSync(join(tmpdir(), "release-status-"));
  const same = () => { const { held: _h, failed: _f, ...theirs } = phi.releaseStatus(home), ours = releaseStatus(home); assert.deepEqual(ours, theirs); return ours; };
  assert.deepEqual(same(), { live: "", candidate: "", reason: "", stability: "unknown" });
  mkdirSync(join(home, "releases/one"), { recursive: true });
  symlinkSync(join(home, "releases/one"), join(home, "live"));
  phi.recordCandidate(home, "one", "two", "checks running");
  phi.watchResult(home, "one", "stable");
  assert.deepEqual(same(), { live: "one", candidate: "two", reason: "checks running", stability: "stable" });
});
