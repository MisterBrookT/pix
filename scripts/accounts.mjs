#!/usr/bin/env node
// The accounts as JSON, for phi's Settings page: phi runs this and never imports this package.
//   accounts.mjs list
//   accounts.mjs add --provider claude|codex --name <name>   a row and an empty profile folder; no sign-in
//   accounts.mjs remove --id <id>     takes it off the list and ends an open sign-in; its login and files stay
//   accounts.mjs facts                {accounts: {<id>: fact}} (plugins/account/account-facts.ts): data for phi's own rows, no page words
//   accounts.mjs check --id <id>      one real call with that login after a sign-in: {ok, state?, reason?, signedInAs?}; exit 0 also
//                                     when the login did not pass. It may renew the login. The list stays as it is
// The first three print one JSON object: {accounts, providers, add} (accountPage in plugins/account/account-page.ts; after a change, the new
// one), and after an add also {added: <id>}.
// Exit 0 = done. Exit 2 = refused, nothing changed: only {"error": "<text for the page>"}. Exit 1 = crashed.
// Never a token or a key. `list` and `facts` only read; the one program they start is macOS `security` (has a Claude login ended?).
import { addAccount } from "../plugins/account/account-add.ts";
import { accountPage } from "../plugins/account/account-page.ts";
import { accountFacts } from "../plugins/account/account-facts.ts";
import { preloadLoginStates, removeRegistration } from "../plugins/account/accounts.ts";
import { phiStore } from "../plugins/account/phi-host.ts";
import { cancelSignin, checkLogin } from "../plugins/account/signin.ts";
import { bindAccountHost, configProblem } from "../plugins/account/store.ts";

const print = (body, code = 0) => { process.exitCode = code; process.stdout.write(`${JSON.stringify(body)}\n`); };
const [op, ...args] = process.argv.slice(2);
bindAccountHost(phiStore());
/** What is wrong with the arguments, or undefined. */
const wrongArgs = {
	list: () => args.length ? `unknown argument ${args[0]}` : undefined,
	add: () => args.length !== 4 || args[0] !== "--provider" || args[2] !== "--name" ? "add needs --provider <provider> --name <name>" : undefined,
	remove: () => args.length !== 2 || args[0] !== "--id" ? "remove needs --id <id>" : undefined,
	facts: () => args.length ? `unknown argument ${args[0]}` : undefined,
	check: () => args.length !== 2 || args[0] !== "--id" ? "check needs --id <id>" : undefined,
};
/** The two that answer something else than the page. */
const own = {
	facts: async () => { await preloadLoginStates(); return { accounts: Object.fromEntries(accountFacts().map(({ id, label: _label, ...f }) => [id, f])) }; },
	check: async () => await checkLogin(args[1]) ?? { error: "Unknown account" },
};
/** Does the change -> {error} when refused, else what the answer says besides the list. */
const change = {
	list: () => ({}),
	add: () => { const r = addAccount(args[1], args[3]); return r.error ? r : { added: r.id }; },
	remove: async () => { if (!removeRegistration(args[1])) return { error: "Unknown account" }; await cancelSignin(args[1], {}, true); return {}; },
};
const known = Object.hasOwn(wrongArgs, op ?? ""), problem = known ? wrongArgs[op]() ?? configProblem() : `unknown command ${op ?? ""}`.trim();
const done = problem ? { error: problem } : await (own[op] ?? change[op])();
if (done.error) print(done, 2);
else if (own[op]) print(done);
else { await preloadLoginStates(); print({ ...accountPage(), ...done }); }
