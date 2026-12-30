// A search index in SQLite that several Pi processes keep up to date at the same time (history search, /health agents).
// Rule: read what decides a write (how far a file was indexed) under the write lock, or two processes add the same rows (2026-12-25).
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ownCopy, phiHome } from "./phi-home.ts";
import { useWal } from "./phidb.ts";

/** The index file. scripts/own-data.mjs copies it to ~/.pix. An older version goes on with the one in ~/.phi: both are filled from the
 * session files, each from where it stopped, so neither misses anything. */
export const historyDb = (home = phiHome()): string => process.env.PHI_HISTORY_DB ?? (home === phiHome() ? ownCopy("history.db") : join(home, "history.db"));

/** Run `work` under the write lock: all of it is saved, or nothing. */
export function locked<T>(d: DatabaseSync, work: () => T): T {
	d.exec("BEGIN IMMEDIATE");
	try { const r = work(); d.exec("COMMIT"); return r; } catch (e) { d.exec("ROLLBACK"); throw e; }
}

/** Open the index at `path` and make its tables; one that is only half set up is closed, never returned. */
export function openIndex(path: string, tables: (d: DatabaseSync) => void): DatabaseSync {
	mkdirSync(dirname(path), { recursive: true });
	const d = new DatabaseSync(path);
	try { d.exec("PRAGMA busy_timeout=5000"); useWal(d); locked(d, () => tables(d)); } catch (e) { d.close(); throw e; }
	return d;
}
