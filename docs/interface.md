# The pix interface, version 1

pix runs with official Pi alone. Another program, such as phi, may use pix through what is on this page and nothing else. It is optional for both: pix never needs that program, and that program hides what it cannot use.

## Finding it

`package.json` of the installed pix has:

```json
"pixInterface": { "version": 1, "parts": { "board": ["hub", "web"] }, "commands": ["accounts"], "api": { "session": ["sessionParents"] } }
```

- `version` covers everything here. There is no second number in the output of a command.
- A reader that does not know the version hides pix's parts and says so in its log. It does not guess.
- Version 1 only gains: new parts, commands and fields. A reader ignores fields it does not know. Removing or changing something makes version 2.
- pix versions from before 31 Dec 2026 have no `pixInterface`. They work like version 1.

## Inspector tabs

`pixInterface.inspectorTabs`: what pix adds to the default tabs of the page's inspector, as `{ name, icon, sections }`. A tab the page already has gets the sections; a new name is a tab at the end. It only changes the defaults: a list the user saved stays as it is. The sections are drawn by pix's `web.ts` parts.

## Commands

`node <pix>/scripts/<name>.mjs <operation>`. One JSON object on stdout. Exit 0: done. Exit 2: refused, nothing changed, only `{"error": "<text for people>"}`. Exit 1: crashed. No token or key is ever printed.

| Command | Operations | Answer |
|---|---|---|
| `scripts/accounts.mjs` | `list`, `add`, `remove` | `accounts`, `providers`, `add`; after an add also `added` |
| | `facts` | `accounts`: per id the `provider`, `state`, `windows` and more (`AccountFact` in `plugins/account/account-facts.ts`) |
| | `check --id <id>` | `ok`, and `state`, `reason`, `signedInAs` when known |
| `scripts/model-roles.mjs` | `read`, `set` | `roles`, `auto`, `defaults`, `families`, `models`, `thinking` |

The arguments are at the top of each script.

## Parts

Files a page server may load: `plugins/<name>/hub.ts` and `plugins/<name>/web.ts`. The types are in `plugins/shared/hub-plugin.ts`.

| Part | Files | Adds |
|---|---|---|
| `account` | hub | sign-in routes, usage readings, login renewal |
| `agents` | hub, web | workflows and their runs |
| `board` | hub, web | the drawing board |
| `chat` | hub | messages between sessions |
| `foryou` | hub, web | the 4u list |
| `health` | hub, web | the health pages |

- `hub.ts` exports `hub` (called once with a `HubContext`), and may export `relay` (which requests may come from a phone) and `job` (background work; returns its stop).
- `web.ts` exports `web`: `{ css, js }`, lists of page pieces.

### What the page pieces need from the page

`pixInterface.page` in `package.json` is the whole list, and `tests/core/page-contract.test.mjs` works it out from the code, so it is never behind. A page that loads pix's `web.ts` parts must have all of it. Its own tests can read the list and check.

| Field | What |
|---|---|
| `names` | functions and variables of the page script, such as `api`, `hooks`, `sheet` |
| `ids` | elements that are in the page before pix's pieces run |
| `classes` | style classes that the page defines and pix puts on its own elements, such as `title`. Agreed with phi by hand; the test fails when pix uses a class that is neither styled here nor listed |
| `hooks` | the `hooks.on` names pix listens to; the page calls each with `hooks.run` |
| `vars` | style variables pix reads and does not set itself |
| `after` | the places in the page where pix puts its pieces, by name, such as `style:chat`. The page gives each name a place; without one of them it cannot be built |

`inspGo` takes one event: `{ type: "tab" | "open", tab? }` shows a tab, `{ type: "close" }` closes, `{ type: "toggle", tab }` closes when that tab is the one shown and else opens on it. An unknown tab means the last one shown.

`tests/stand-in/page.mjs` is a small page with this list and nothing more. pix's own page tests run on it, without phi.

To take a name away: pix stops using it and is released, then the page drops it. To add one: the page has it first.

## Functions

`plugins/<name>/api.ts`: plain functions for data that pix owns. They need no Pi and no server, and work in a session, a page server or a script. The caller never opens pix's files itself, so pix may move them. `package.json` lists them under `pixInterface.api`; one that is not listed is not there yet.

| File | Function | Does |
|---|---|---|
| `plugins/account/api.ts` | `accountList()` | the accounts, in order (`AccountEntry` in `plugins/account/store.ts`) |
| | `updateAccountList(fn)` | `fn(accounts)` returns the new list, or `undefined` for no change; answers the list as saved. One write lock, every other setting stays; `fn` is synchronous and only computes |
| | `sessionTurns(session)` | that session's model turns, oldest first, as event log lines (`plugins/shared/event-log.ts`); `[]` when there are none. No `home` argument: `$STATE_EVENTS` names another folder |
| `plugins/session/api.ts` | `sessionParents()` | `{ parents: Record<id, id>, times: Record<id, ms> }`. A parent `""` = set to none |
| | `updateSessionParents(fn)` | `fn({ parents, times })` returns the new pair, or `undefined` for no change. One write transaction, so nobody's change is lost; `fn` is synchronous and only computes |
| `plugins/fast-mode/api.ts` | `fastFallbacks()` | `string[]`: the models (`provider/id`) that refused fast mode |
| | `setFastFallbacks(keys)` | replaces the list |
| `plugins/history/api.ts` | `searchText(query)` | `{ file, session, name, at, role, snippet }[]`, best first, one per session file; `undefined` when there is no index |

Each takes an optional last argument `home`, for tests only. The account functions throw, with a text for people, when the settings file is broken or the new list is wrong; nothing is changed then.

`cache-event`, `cache-daily` and `proc-usage` get no function: `scripts/usage.mjs` and `scripts/cache-watch.mjs` here print what they say.

## Session hooks

Events on `pi.events` inside one Pi session. Nobody has to answer: pix has a default for each.

Only the names below count. pix versions from before 2027 also sent and heard each hook under `phi:` instead of `pix:`; a program that must work with those too sends the same object under both names, `pix:` first, and handles each object it hears once. The payload is always an object.

pix tells:

| Name | Fields | When |
|---|---|---|
| `pix:question:open` | `id`, `question`, `context?`, `options`, `questions?` | a question waits for the user |
| `pix:question:close` | `id`, `answer?` | it was answered or dropped |
| `pix:background-changed` | none | a job or helper started, changed or ended |
| `pix:background-job-end` | `id`, `state` | a job ended |

pix listens; the other side sends:

| Name | Fields | Meaning |
|---|---|---|
| `pix:question:answer` | `id`, `answer` | an answer given elsewhere, as on a phone |
| `pix:brook-input` | `text` | the prompt that follows was typed by the user |

pix answers; the asker sends an object and pix fills it before `emit` returns:

| Name | pix fills |
|---|---|
| `pix:busy:query` | per plugin name `{ busy?: string, due?: number }` |
| `pix:background-state:query` | the fields of `BackgroundState` (`plugins/shared/background-state.ts`) |
| `pix:auto-model:query` | `model?`, `thinking?` |
| `pix:role-tools:query` | `role`, `tools?` (`null` = all) |
| `pix:capability-actions:query` | adds to `actions` for the asked `capabilityId` |
| `pix:talk:hold` | `held: true` when `/talk` is on: pix has the asked `message` (with `options`, both as for `pi.sendMessage`) and delivers it when `/talk` ends. Otherwise the asker sends it itself |

pix asks; the other side may fill in:

| Name | Fields |
|---|---|
| `pix:services:query` | display only: `nativeComponent`, `registerMessageRenderer`, `setScreenPart`, `withSpecialistExposure`, `reportCallbackError`, `readConfig` (for `knobs.ui`) |

pix asks someone to act:

| Name | Fields besides `answer` | Resolves with | Without an answer pix |
|---|---|---|---|
| `pix:session:start` | `id`, `cwd`, `name`, `tmuxName`, `prompt`, `parent` (`""` = none), `role` | nothing | starts it in tmux |
| `pix:session:wake` | `id`, `cwd`, `name` | nothing | starts it in tmux |
| `pix:session:restart` | `id`, `cwd`, `name`, `parent`, `force`, `caller` | nothing | stops it and starts it in the same pane |
| `pix:session:end` | `id`, `name` | nothing | asks the process to stop |
| `pix:workflows:request` | `path`, `body?` | `{ status, body }` | says that workflows need the app |

- `answer(promise)` means "I do it". Call it before the handler returns. The first call counts; it returns `false` when someone else has the job.
- Answered means pix does nothing itself, also when the promise rejects: the error's text is shown to the user as it is. Trying a second way could start a session twice.
- Who answers `start`, `wake` or `restart` takes the start claim itself; pix does not take it before asking. The claim is the file `~/.pi/agent/run/start-<session id>`: made with the exclusive flag, counted by its age (120 s), deleted when the start clearly fails and when the session ends.
- `restart` may stay unanswered. pix then does it alone.
- Outside a session (alerts, the release follower) there is nobody to ask, so pix uses its default, with the claim. Only a wake can be handed over there too: `knobs.chat.wakeCommand` in config.json names a script, which pix runs as `node <path> wake <session id>`, without taking the claim:

| Exit | Means | pix |
|---|---|---|
| 0 | taken | does nothing |
| 3 | the app's server does not run | starts it in tmux |
| other, or no answer in 30 s | refused, or not clear | does not try another way; Health's next run asks again, and after 3 tries in all tells its receiver once |

- No script set, or its file is not there: pix starts it in tmux.

## Not part of version 1

`plugins/<name>/config.ts`, and the fields `kvGet`, `kvSet`, `kvDel`, `logAdd`, `logRead`, `phiHome`, `singleInterval` and `stopSingle` of `pix:services:query`: how pix uses phi today, to be removed. A name that is not on this page is private.
