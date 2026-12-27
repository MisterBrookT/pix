#!/usr/bin/env node
// The accounts as JSON, for phi's Settings page: phi runs this and never imports this package.
//   accounts.mjs list
//   accounts.mjs add --provider claude|codex --name <name>   a row and an empty profile folder; no sign-in
//   accounts.mjs remove --id <id>     takes it off the list and ends an open sign-in; its login and files stay
// Each prints one JSON object: {accounts, providers, add} (accountPage in plugins/account/account-page.ts; after a change, the new
// one), and after an add also {added: <id>}.
// Exit 0 = done. Exit 2 = refused, nothing changed: only {"error": "<text for the page>"}. Exit 1 = crashed.
// Never a token or a key. `list` only reads; the one program it starts is macOS `security` (has a Claude login ended?).
import { addAccount } from "../plugins/account/account-add.ts";
import { accountPage } from "../plugins/account/account-page.ts";
import { preloadLoginStates, removeRegistration } from "../plugins/account/accounts.ts";
import { phiStore } from "../plugins/account/phi-host.ts";
import { cancelSignin } from "../plugins/account/signin.ts";
import { bindAccountHost, configProblem } from "../plugins/account/store.ts";

const print = (body, code = 0) => { process.exitCode = code; process.stdout.write(`${JSON.stringify(body)}\n`); };
const [op, ...args] = process.argv.slice(2);
bindAccountHost(phiStore());
/** What is wrong with the arguments, or undefined. */
const wrongArgs = {
	list: () => args.length ? `unknown argument ${args[0]}` : undefined,
	add: () => args.length !== 4 || args[0] !== "--provider" || args[2] !== "--name" ? "add needs --provider <provider> --name <name>" : undefined,
	remove: () => args.length !== 2 || args[0] !== "--id" ? "remove needs --id <id>" : undefined,
};
/** Does the change -> {error} when refused, else what the answer says besides the list. */
const change = {
	list: () => ({}),
	add: () => { const r = addAccount(args[1], args[3]); return r.error ? r : { added: r.id }; },
	remove: async () => { if (!removeRegistration(args[1])) return { error: "Unknown account" }; await cancelSignin(args[1], {}, true); return {}; },
};
const known = Object.hasOwn(change, op ?? ""), problem = known ? wrongArgs[op]() ?? configProblem() : `unknown command ${op ?? ""}`.trim();
const done = problem ? { error: problem } : await change[op]();
if (done.error) print(done, 2);
else { await preloadLoginStates(); print({ ...accountPage(), ...done }); }
