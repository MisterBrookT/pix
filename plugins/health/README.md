# health

`/health` shows how work and the Mac are doing. `/health` alone is the summary and names the other views. It is for brook only: no view is ever sent to the model. phi's Health page shows the same views (`scripts/health.mjs`).

## Read the numbers

- Every view is the last saved result and shows its time. The background run renews summary, dev, mac and repos about every 10 minutes, agents and rhythm every hour. `node plugins/health/dev-store.ts` renews dev now.
- **agents:** one line per session. Agent % is thinking plus reading and editing files. `ok` means 60% or more; below that the line names what the session waited on most. A wait is avoidable when it only repeated the poll before it, or when nothing else ran meanwhile and the next step did not use its result (the exact rule is on `avoidable` in `time-classify.ts`).
- **dev:** `main` is red from the first red run after the last green one. A nightly without a result file counts as red.
- The evening note is only a note. Nothing is blocked.

## When an alert comes

- Every alert goes to one session, the `receiver` in `~/.pix/config/health.json`. It judges, then hands it to the right session; the alert names who that probably is. An alert that is open stays with the session that has it, up to its "fixed" note.
- The same file holds all limits and on/off per rule (`settings.ts` has the format and the defaults). A rule that is off is still checked and shown on the Health page, but nobody is told. Mac memory (short), disk and 4u sources are told at most once a day; what comes back on that day is on the page only. Critical memory is told each time it happens. A missing or wrong file: the lead in `owners.json` gets the alerts, and `/health` says so in red.
- `"server": "http://127.0.0.1:8787/api/ping"` in that file makes Health say when phi's server is down. phi tells its own broken releases, relay and nights, and cannot tell this one itself. Leave the line out without phi.
- `/health alerts` and the page's Health section (the inspector's +) show what happened in 7 days and the rules. "Handed to" is only shown when the receiver's message has `Alert (<key>)` in it.
- `owners.json` gives out the issues (`owners.ts`). Without it no issue is given out.
- The checks are in `runner.ts`. Run them once by hand: `node plugins/health/runner.ts`.
- A nightly failure keeps one issue per test file. At most 2 files a night are told; still broken 2 nights later, once more.
- Other programs send with `scripts/alert.mjs` to a session they choose; the page lists those apart.
- The first full index of agent time runs by hand: `node plugins/health/time-store.ts [days]`.

Check: `node scripts/test.mjs tests/health/*.test.mjs`.
