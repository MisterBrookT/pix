// For other programs (docs/interface.md): search what was said in all sessions. Read-only; the history plugin fills the index.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { historyDb } from "../shared/index-db.ts";

export interface TextHit { file: string; session: string; name: string; at: string; role: string; snippet: string }
interface Row { file: string; at: string; role: string; text: string; session: string | null; name: string | null }
const HITS = 15, WIDTH = 140;

/** Best first, one hit per session file. Undefined: there is no index. The index finds words of 3 letters and more: all of them,
 *  else any of them. */
export function searchText(query: string, home?: string): TextHit[] | undefined {
	const path = historyDb(home);
	if (!existsSync(path)) return undefined;
	const words = query.split(/\s+/).map(w => w.replace(/"/g, "")).filter(w => [...w].length >= 3);
	if (!words.length) return [];
	const d = new DatabaseSync(path, { readOnly: true });
	try {
		d.exec("PRAGMA busy_timeout=5000");
		const run = (match: string) => d.prepare(`SELECT docs.file, docs.at, docs.role, docs.text, files.session, files.name FROM fts JOIN docs ON docs.rowid=fts.rowid
			LEFT JOIN files ON files.path=docs.file WHERE fts MATCH ? ORDER BY bm25(fts), docs.at DESC LIMIT 60`).all(match) as unknown as Row[];
		const phrases = words.map(w => `"${w}"`), all = run(phrases.join(" AND "));
		const rows = all.length || words.length === 1 ? all : run(phrases.join(" OR ")), files = new Map<string, TextHit>();
		for (const r of rows) if (!files.has(r.file) && files.size < HITS)
			files.set(r.file, { file: r.file, session: r.session ?? "", name: r.name ?? r.session ?? "", at: r.at, role: r.role, snippet: snippet(r.text, words) });
		return [...files.values()];
	} finally { d.close(); }
}

function snippet(text: string, words: string[]): string {
	const flat = text.replace(/\s+/g, " "), low = flat.toLowerCase();
	const found = words.map(w => low.indexOf(w.toLowerCase())).filter(i => i >= 0), start = found.length ? Math.max(0, Math.min(...found) - 40) : 0;
	return (start > 0 ? "…" : "") + flat.slice(start, start + WIDTH) + (start + WIDTH < flat.length ? "…" : "");
}
