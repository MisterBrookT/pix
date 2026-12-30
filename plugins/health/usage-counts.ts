// brook 12-10: "a usage counter so we can later cut unused features with evidence". phi.db table usage(name, day, count): one
// row per name per local day. Names: "/cmd" (a slash command entered in the TUI), "phone:<action>" (phi's page).
// /health agents usage shows the last 30 days.
import { usageAdd, usageSince } from "../shared/phidb.ts";

const dayOf = (ms: number) => { const t = new Date(ms); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
const NAME = /^[\w:/.-]{1,60}$/;

/** Adds one use; false (nothing stored) for a malformed name. Never throws. */
export function countUse(name: unknown, now = Date.now(), h?: string): boolean {
	if (typeof name !== "string" || !NAME.test(name)) return false;
	try { usageAdd(name, dayOf(now), h); return true; } catch { return false; }
}
export const usageRows = (days = 30, now = Date.now(), h?: string): { name: string; count: number }[] => usageSince(dayOf(now - (days - 1) * 86400_000), h);
export function renderUsage(rows: { name: string; count: number }[]): string {
	if (!rows.length) return "No usage counted in the last 30 days.";
	const w = Math.max(...rows.map(r => r.name.length));
	return ["Uses in the last 30 days (slash commands, phone: actions)", ...rows.map(r => `${r.name.padEnd(w)}  ${r.count}`)].join("\n");
}
/** "/name args" -> "/name" when name is a registered command, else undefined. */
function slashName(text: string, known: Set<string>): string | undefined {
	const m = /^\/([^\s]+)/.exec(text.trim());
	return m && known.has(m[1]!) ? `/${m[1]}` : undefined;
}
/** Counts every slash command entered in the TUI: on Enter, the editor text names a registered command. */
type Pi = { getCommands?: () => { name: string }[] };
type Ctx = { mode?: string; ui?: { onTerminalInput?: (f: (d: string) => undefined) => unknown; getEditorText?: () => string } };
export function watchSlashCommands(pi: Pi, ctx: Ctx, h?: string) {
	const ui = ctx.ui;
	if (ctx.mode !== "tui" || !ui?.onTerminalInput) return;
	ui.onTerminalInput((data: string) => {
		if (data !== "\r") return undefined;
		const name = slashName(ui.getEditorText?.() ?? "", new Set((pi.getCommands?.() ?? []).map(c => c.name)));
		if (name) countUse(name, Date.now(), h);
		return undefined;
	});
}
