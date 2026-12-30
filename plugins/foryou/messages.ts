// brook 2026-12-30: what 4u judged important, for scripts/4u.mjs `messages`. Read only.
import { readOnlyDb } from "./db.ts";

const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", " ");
/** The moment a source's time names: `2026-11-27 09:14` and a bare date are local, ISO has its own zone, digits are an epoch. */
function moment(time: string): number {
	const t = time.trim();
	if (/^\d{10}$|^\d{13}$/.test(t)) return Number(t) * (t.length === 10 ? 1000 : 1);
	return Date.parse(/^\d{4}-\d\d-\d\d$/.test(t) ? `${t}T00:00` : t.replace(/^(\d{4}-\d\d-\d\d) (?=\d\d:)/, "$1T"));
}
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** One line per message, newest first: time, source, sender, text. */
export function messageLines(o: { all?: boolean; days?: number; find?: string; limit?: number } = {}, dir?: string, now = Date.now()): string[] {
	const d = readOnlyDb(dir), find = o.find?.toLowerCase(), since = now - (o.days ?? 7) * 86_400_000;
	try {
		// A source without a readable time: when its round ran.
		const rows = d.prepare(`SELECT m.time, m.source, m.sender, m.text, m.verdict, coalesce(r.started,'') AS round_at FROM messages m LEFT JOIN rounds r ON r.id=m.round ${o.all ? "" : "WHERE m.verdict='pass'"}`)
			.all() as { time: string; source: string; sender: string; text: string; verdict: string; round_at: string }[];
		return rows.map(r => ({ ...r, at: moment(r.time ?? "") || moment(r.round_at) }))
			.filter(r => r.at >= since && (!find || `${r.source}\n${r.sender}\n${r.text}`.toLowerCase().includes(find)))
			.sort((a, b) => b.at - a.at).slice(0, o.limit ?? 50)
			.map(r => `${local(r.at)}  ${flat(r.source)}  ${flat(r.sender)}  ${r.verdict === "pass" ? "" : "(dropped) "}${flat(r.text)}`);
	} finally { d.close(); }
}
