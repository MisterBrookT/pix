// For other programs (docs/interface.md): the account list. They call this and never open pix's settings file.
import { configProblem, readConfig, updateAccounts } from "../shared/config.ts";
import { phiHome } from "../shared/phi-home.ts";
import { read, type Event } from "../shared/event-log.ts";
import type { AccountEntry } from "./store.ts";

/** The accounts in the order of the settings file. Throws when that file is broken; readConfig alone would give the last good list. */
export function accountList(home = phiHome()): AccountEntry[] {
	const problem = configProblem(home);
	if (problem) throw new Error(problem);
	return structuredClone(readConfig(home).accounts);
}

/** `fn` is synchronous and only computes: the write lock is held while it runs. It returns the new list, or undefined for no change. A
 *  broken file or a wrong list throws and changes nothing. Returns the list as saved. */
export const updateAccountList = (fn: (now: AccountEntry[]) => AccountEntry[] | undefined, home = phiHome()): AccountEntry[] => updateAccounts(fn, home);

/** One session's model turns, oldest first, each once, wherever the release that wrote them kept them. None = []. */
export const sessionTurns = (session: string): Event[] => read("session", session).filter(e => e.event === "turn");
