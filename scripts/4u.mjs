#!/usr/bin/env node
// brook's 4u list and messages, for sessions; `resolve` is also for outside programs (docs/method/4u-intake.md).
// Exit 0 ok, 2 refused/bad args, 1 Phi failure.
import { intake, IntakeError } from "../plugins/foryou/intake.ts";
import { ADD_REFUSED } from "../plugins/foryou/db.ts";
import { addItem, listText, removeItem, updateItem } from "../plugins/foryou/items.ts";
import { directRun, requestMemory } from "../plugins/foryou/direct-run.ts";
import { messageLines } from "../plugins/foryou/messages.ts";
import { previewMemoryEdit } from "../plugins/foryou/proactive-memory.ts";
import { paths } from "../plugins/foryou/proactive.ts";
import "../plugins/foryou/state-log.ts";

const RESOLVE = 'Usage: 4u.mjs resolve --source <s> --key <k> [--why "..."]';
const HELP = `Usage: 4u.mjs <command>

The list (one flat list, shared by every session)
  list                                 open items: id, text, (source)
  add --text <t> [--source <s>] [--source-key <k>] [--ref <message id>]...
                                       only when brook asked for it in this run; source: default this session's name
  update <id> --text <t>               new text: one short line, who + what
  remove <id> [--why <w>]              take it off (kept as closed, with the reason)

Messages 4u read (Feishu, WeChat, mail...), newest first: time, source, sender, text
  messages [--all] [--days N] [--find <text>] [--limit N]
                                       what 4u judged important; --all adds what it dropped, marked (dropped)
                                       --find looks in source, sender and text; default 7 days, 50 rows; kept about 30 days

Memory about brook (facts about him and his preferences)
  remember [--add <line>]... [--remove <exact line>]...
                                       writes nothing itself: brook gets the question Save / Don't save with these lines, and
                                       his answer comes with this tool call's result. No screen to ask on: not saved.
  Facts about other people: people fact <name> --add <line> (plugins/foryou/people-cli.ts); written at once.

Outside programs
  resolve --source <s> --key <k> [--why <w>]
                                       close the notice they once added; prints one JSON line

add and remember work only in a run brook started himself with a prompt: not from a subagent, another program, or a run started
by a chat message, a job or a timer. Repeat --ref, --add and --remove for more than one.
Exit: 0 ok, 2 refused or bad arguments, 1 failure.
`;
const REMEMBER_REFUSED = "4u remember refused: only a run brook started himself with a prompt can ask to change his memory.";
const out = s => process.stdout.write(`${s}\n`);
const stop = (m, usage = "See: 4u.mjs --help") => { process.stderr.write(`${m}\n${usage}\n`); process.exit(2); };

/** `flags`: name -> "text" | "many" | "yes"; `ids`: how many plain words the command takes. */
function parse(args, flags, ids = 0) {
	const r = { ids: [] };
	for (let i = 0; i < args.length; i++) {
		const a = args[i], kind = a.startsWith("--") && Object.hasOwn(flags, a.slice(2)) ? flags[a.slice(2)] : undefined, name = a.slice(2);
		if (!kind) { if (a.startsWith("-")) stop(`unknown flag ${a}`); r.ids.push(a); continue; }
		if (kind === "yes") { r[name] = true; continue; }
		const v = args[++i];
		if (v === undefined) stop(`${a} needs a value`);
		if (kind === "many") (r[name] ??= []).push(v); else r[name] = v;
	}
	if (r.ids.length !== ids) stop(ids ? "one item id needed" : `unexpected ${r.ids[0]}`);
	return r;
}
const number = (v, name, whole) => { if (v === undefined) return undefined; const n = Number(v); if (!(n > 0) || (whole && !Number.isInteger(n))) stop(`--${name} needs a ${whole ? "whole " : ""}number above 0`); return n; };

const COMMANDS = {
	list(args) { parse(args, {}); out(listText()); },
	add(args) {
		const run = directRun();
		if (!run) stop(ADD_REFUSED);
		const p = parse(args, { text: "text", source: "text", "source-key": "text", ref: "many" });
		const it = addItem({ text: p.text ?? "", source: p.source || run.name, refs: p.ref, sourceKey: p["source-key"], by: run.name }, undefined, undefined, { kind: "direct-prompt" });
		if (!it) stop("add needs --text (and --source when the session has no name).");
		out(`Added ${it.id}.`);
	},
	update(args) {
		const p = parse(args, { text: "text" }, 1);
		if (!updateItem(p.ids[0], p.text ?? "")) stop(`No item ${p.ids[0]}, or empty text.`);
		out(`Updated ${p.ids[0]}.`);
	},
	remove(args) {
		const p = parse(args, { why: "text" }, 1);
		if (!removeItem(p.ids[0], p.why ?? "")) stop(`No item ${p.ids[0]}.`);
		out(`Removed ${p.ids[0]}.`);
	},
	messages(args) {
		const p = parse(args, { all: "yes", days: "text", find: "text", limit: "text" });
		out(messageLines({ all: p.all, find: p.find, days: number(p.days, "days"), limit: number(p.limit, "limit", true) }).join("\n") || "(none)");
	},
	remember(args) {
		const run = directRun();
		if (!run) stop(REMEMBER_REFUSED);
		const { add = [], remove = [] } = parse(args, { add: "many", remove: "many" });
		if (!add.length && !remove.length) stop("remember needs --add or --remove lines.");
		if (!previewMemoryEdit(paths().dir, "index", add, remove, run.name || "4u")) { out("Nothing to save: already there, or the lines to remove were not found."); return; }
		const ask = requestMemory(run, process.env.PI_SESSION_ID, add, remove);
		out(`Nothing saved yet: brook is being asked (request ${ask.id}). His answer comes with this tool call's result; do not ask again.`);
	},
	// Outside programs call this one: its arguments, output and exit codes stay as they are.
	resolve(args) {
		const r = { op: "resolve" }, names = new Map([["--source", "source"], ["--key", "key"], ["--why", "why"]]);
		for (let i = 0; i < args.length; i++) {
			const a = args[i], v = args[++i], name = names.get(a);
			if (v === undefined) stop(`${a} needs a value`, RESOLVE);
			if (!name) stop(`unknown flag ${a}`, RESOLVE);
			r[name] = v;
		}
		try { out(JSON.stringify(intake(r))); }
		catch (e) { if (e instanceof IntakeError) stop(e.message, RESOLVE); throw e; }
	},
};
const [op, ...args] = process.argv.slice(2);
if (["--help", "-h", "help"].includes(op) || (op !== "resolve" && ["--help", "-h"].includes(args[0]))) process.stdout.write(HELP);
else if (!Object.hasOwn(COMMANDS, op ?? "")) stop(`unknown command ${op ?? ""}`);
else try { COMMANDS[op](args); } catch (e) { process.stderr.write(`4u: ${e?.message ?? e}\n`); process.exit(1); }
