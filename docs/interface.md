# The pix interface, version 1

pix runs with official Pi alone. Another program, such as phi, may use pix through what is on this page and nothing else. It is optional for both: pix never needs that program, and that program hides what it cannot use.

## Finding it

`package.json` of the installed pix has:

```json
"pixInterface": { "version": 1, "parts": { "board": ["hub", "web"] }, "commands": ["accounts"] }
```

- `version` covers everything here. There is no second number in the output of a command.
- A reader that does not know the version hides pix's parts and says so in its log. It does not guess.
- Version 1 only gains: new parts, commands and fields. A reader ignores fields it does not know. Removing or changing something makes version 2.
- pix versions from before 31 Dec 2026 have no `pixInterface`. They work like version 1.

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
| `account` | hub | sign-in routes, usage readings, login renewal, notices |
| `agents` | hub, web | workflows and their runs |
| `board` | hub, web | the drawing board |
| `chat` | hub | messages between sessions |
| `foryou` | hub, web | the 4u list |
| `health` | hub, web | the health pages |

- `hub.ts` exports `hub` (called once with a `HubContext`), and may export `relay` (which requests may come from a phone) and `job` (background work; returns its stop).
- `web.ts` exports `web`: `{ css, js }`, lists of page pieces.

## Not part of version 1

`plugins/<name>/host.ts` and `config.ts`, and the events named `phi:*`. phi uses them today. They stay until both sides have moved to `pix:*` hooks, which will be added here.
