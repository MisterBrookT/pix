# account

Which logins exist, how much each has left, and which one a request uses. How the choice works: `docs/method/models.md`.

## Accounts by hand

```sh
cd plugins/account
node accounts-cli.ts list
node accounts-cli.ts usage [--json] [--force]   # refresh, then % left and reset times
node accounts-cli.ts add work --label "Work"    # prints the login command; run it yourself
node accounts-cli.ts disable work
node accounts-cli.ts enable work
node accounts-cli.ts remove work                # keeps the login; prints how to delete it
```

It never prints a token and never logs in or out by itself. A `config.json` that cannot be read is an error, never the defaults, so a switched-off account is not used by mistake.

## When an account does not work

`/account` shows every active account with its state, what is left and when the login ends.

| It says | What to do |
|---|---|
| signed out, login expired or refused | Sign in from the row, on the Mac or the phone. A Claude login ends about 30 days after `claude auth login`; renewing never extends that |
| signed in as X, expected Y | Sign in with the right account. Nothing is renewed or written until then |
| shared with the ChatGPT app | Sign in from the row; it makes a Codex home of its own (below) |
| renewal failed | It tries again by itself. If it stays, sign in |
| `-` with an age | The last reading is older than its window. `usage --force` reads again |

After a sign-in one real call checks the account; until it passes the row keeps the reason. phi's page asks `GET /api/accounts/signin/<id>` for one `step` (starting, open, checking, done, wrongEmail, failed); the login runs in tmux, so a reload loses nothing, and one that nobody finishes ends after an hour.

**Every Codex account needs its own home (`~/.codex-<id>`).** The ChatGPT app and the plain `codex` command share `~/.codex`. The app once signed in there as another account, and phi renewed the wrong login.

**Google:** `agy` on PATH, else `/opt/homebrew/bin/agy`. Homebrew installs and updates it. Without it there is no row.

**Plain Pi, no phi:** without an account list, the Claude Code or Codex CLI login is used. If there is none, a subscription login made with Pi's `/login` is (`shared/pi-login.ts`); Pi sends the request and renews that login. A saved API key is not used, since it costs money.

## Network failures

They say nothing about an account, so routing never reads them. To see them:

```sh
sqlite3 -readonly ~/.phi/phi.db "select datetime(at/1000,'unixepoch','localtime'), data from log where kind='network-failure' order by at desc limit 20"
```

For phi, `scripts/accounts.mjs` prints the accounts and one line per provider as JSON (`account-page.ts` holds the words, `account-facts.ts` the rules), and adds or removes one. phi is taking over the rows and the sign-in, one provider at a time: for that, `accounts.mjs facts` prints the data without words and `accounts.mjs check --id <id>` makes the one call after a sign-in. Renewal, routing and usage stay here. Check: `node scripts/test.mjs tests/account/*.test.mjs`.
