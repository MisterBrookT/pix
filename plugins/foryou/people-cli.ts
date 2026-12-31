#!/usr/bin/env node
// brook 12-01: `people` on PATH (~/.local/bin/people -> this file, installed by `npm run people:install`). Reads and
// writes the foryou.db people table ($PHI_PROACTIVE_DIR or ~/.phi/proactive) through people.ts.
import { readFileSync } from "node:fs";
import { addPerson, findPeople, importPeople, parsePeopleMd, getPerson, listPeople, rememberPerson, removePerson, updatePerson, type Person, type PersonInput } from "./people.ts";

const USAGE = `Usage: people add --name <name> [--alias <a>]... [--background <text>]
       people update <name> [--name <new>] [--alias <a>]... [--background <text>] [--last-at <date>] [--last-note <text>]
                     (--background replaces the whole text)
       people fact <name> [--add <line>]... [--remove <text>]... [--alias <a>]...   (keeps the rest of the background; adds a new person)
       people rm <name> | find <text> | show <name> | list [--json] [--ids]
       (Feishu/WeChat ids stay stored for matching; --ids shows them)
       people import <people.md>   (one-time move from the old about-me people.md)
`;
const out = (s: string) => process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
const fail = (s: string): never => { process.stderr.write(s.endsWith("\n") ? s : `${s}\n`); process.exit(2); };

function flags(args: string[]): { rest: string[]; f: PersonInput; json: boolean; ids: boolean; add: string[]; remove: string[] } {
	const rest: string[] = [], add: string[] = [], remove: string[] = [], f: PersonInput = {}; let json = false, ids = false;
	for (let i = 0; i < args.length; i++) {
		const a = args[i], v = () => args[++i] ?? fail(`${a} needs a value`);
		if (a === "--name") f.name = v();
		else if (a === "--alias") (f.aliases ??= []).push(v());
		else if (a === "--background") f.background = v();
		else if (a === "--last-at") f.last_at = v();
		else if (a === "--last-note") f.last_note = v();
		else if (a === "--add") add.push(v());
		else if (a === "--remove") remove.push(v());
		else if (a === "--json") json = true;
		else if (a === "--ids") ids = true;
		else if (a.startsWith("--")) fail(`unknown flag ${a}\n${USAGE}`);
		else rest.push(a);
	}
	return { rest, f, json, ids, add, remove };
}
// Feishu open/chat/union ids, WeChat wxid_/gh_ ids and group talkers (...@chatroom): for matching, not for reading.
const ID_RE = /^(?:o[ucn]_[0-9a-z]{8,}|wxid_\w+|gh_\w+|\S+@chatroom|\d{6,})$/i;
const names = (p: Person) => (ids ? p.aliases : p.aliases.filter((a) => !ID_RE.test(a.trim())));
const line = (p: Person) => `${p.name}${names(p).length ? ` (${names(p).join(", ")})` : ""}${p.last_at ? `  last ${p.last_at}` : ""}${p.background ? `\n  ${p.background}` : ""}`;
const show = (p: Person) => [`${p.name}`, `aliases:    ${names(p).join(", ") || "-"}`, `background: ${p.background || "-"}`, `last:       ${p.last_at ? `${p.last_at} ${p.last_note}` : "-"}`, `updated:    ${p.updated_at}`].join("\n");

const [cmd, ...args] = process.argv.slice(2);
const { rest, f, json, ids, add, remove } = flags(args);
if (cmd !== "fact" && add.length + remove.length) fail(`--add and --remove are for people fact\n${USAGE}`);
if (cmd === "add") {
	if (!f.name) fail(USAGE);
	const p = addPerson(f) ?? fail("not added");
	out(`Saved ${p.name}.`);
} else if (cmd === "update") {
	if (!rest[0]) fail(USAGE);
	const old = getPerson(rest.join(" ")) ?? fail(`no person ${rest.join(" ")}`);
	const p = updatePerson(old.name, { ...f, ...(f.aliases ? { aliases: [...old.aliases, ...f.aliases] } : {}) }) ?? fail("not updated");
	out(`Updated ${p.name}.`);
} else if (cmd === "fact") {
	// brook 12-30: one fact at a time, so a session never has to rewrite a person's notes. An unquoted word would become part
	// of the name and make a new person, so the name is one argument.
	const { aliases, ...other } = f;
	if (rest.length !== 1 || !rest[0].trim() || Object.keys(other).length || !(add.length + remove.length + (aliases?.length ?? 0))) fail(`people fact takes one name (quote it) and --add, --remove or --alias\n${USAGE}`);
	rememberPerson({ person: rest[0], add, remove, aliases });
	out(`Saved ${line(getPerson(rest[0]) ?? fail("not saved"))}`);
} else if (cmd === "rm") {
	if (!rest[0]) fail(USAGE);
	if (!removePerson(rest.join(" "))) fail(`no person ${rest.join(" ")}`);
	out(`Removed ${rest.join(" ")}.`);
} else if (cmd === "find") {
	const list = findPeople(rest.join(" "));
	out(json ? JSON.stringify(list) : list.map(line).join("\n") || "(none)");
} else if (cmd === "show") {
	const p = getPerson(rest.join(" ")) ?? findPeople(rest.join(" "))[0] ?? fail(`no person ${rest.join(" ")}`);
	out(json ? JSON.stringify(p) : show(p));
} else if (cmd === "list") {
	const list = listPeople();
	out(json ? JSON.stringify(list) : list.map(line).join("\n") || "(none)");
} else if (cmd === "import") {
	if (!rest[0]) fail(USAGE);
	const r = importPeople(parsePeopleMd(readFileSync(rest[0], "utf8")));
	out(`Imported ${r.added} new, ${r.merged} already there.`);
} else {
	process.stdout.write(USAGE);
	process.exit(cmd ? 2 : 0);
}
