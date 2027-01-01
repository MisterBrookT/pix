// The account store for accounts listed in pix's config.json: pix's state file, config.json and the state event log.
// store.ts binds it in a session, hub.ts in the phone's server (which has no Pi), accounts-cli.ts in the command.
import { kvGet, kvSet, logAdd, logRead, writable } from "../shared/phidb.ts";
import { configProblem, readConfig, writeAccounts } from "../shared/config.ts";
import { ownHome, phiHome } from "../shared/phi-home.ts";
import { emit, mirror, read, root, subjects } from "../shared/event-log.ts";
import type { AccountHost } from "./store.ts";

/** Read, change and write one phi.db record in one write transaction: other processes wait their turn (phi.db's busy timeout), so
 * none overwrites another's change. `fn` is synchronous and only computes: the write lock is held while it runs. */
function kvUpdate<T>(key: string, fallback: T, fn: (current: T) => T): T {
	const db = writable();
	db.exec("BEGIN IMMEDIATE");
	try { const next = fn(kvGet<T>(key, fallback)); kvSet(key, next); db.exec("COMMIT"); return next; }
	catch (e) { if (db.isTransaction) db.exec("ROLLBACK"); throw e; }
}

export const phiStore = (): AccountHost => ({
	home: phiHome, own: ownHome,
	kvGet, kvSet, kvUpdate,
	logAdd, logRead: logRead as AccountHost["logRead"],
	accounts: () => readConfig().accounts,
	writeAccounts: list => writeAccounts(list),
	configProblem,
	routing: () => readConfig().routing,
	state: { mirror, emit, read, root, subjects },
});
