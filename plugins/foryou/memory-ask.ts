// brook, 2026-11-11: "change the 4u memory adding approach, not in 4u, instead, they should just as a normal question.
// you know. so that i can decide instantly. this make whole thing more simple."
// Every agent change to brook's memory or rule files is asked right away in the calling session, like the question tool:
// Save / Don't save. No queue: with no UI nothing is written and the agent asks brook in its reply.

// brook 11-11 (later): it IS the normal question (plugins/question askQuestion): context lines, Save / Don't save, and a
// typed "Something else" on the Mac and the phone card. A typed answer is not applied; it goes back to the asking agent.
import { askQuestion } from "../shared/ask-question.ts";
import { previewMemoryEdit, saveMemoryEdit } from "./proactive-memory.ts";

const SAVE = "Save", DONT = "Don't save";
type Answer = { kind: "save" | "no" | "noui" } | { kind: "typed"; text: string };
type Ask = { id: string; question: string; context: string; events?: any };

/** Ask brook now. "noui" when the session has no dialog UI (headless helper, print mode). Unanswered: Don't save. */
async function askBrook(ctx: any, q: Ask): Promise<Answer> {
	if (!ctx?.hasUI || typeof ctx?.ui?.custom !== "function") return { kind: "noui" };
	const events = q.events ?? { on: () => () => {}, emit() {} };
	// The question context turns "- x" into a bullet; a true minus keeps removed lines readable.
	const context = q.context.replace(/^- /gm, "\u2212 ");
	try {
		const { result } = await askQuestion(events, q.id, { question: q.question, context, options: [{ label: SAVE, description: "Apply this change now" }, { label: DONT, description: "Change nothing" }] }, ctx, 1);
		if (!result) return { kind: "no" };
		if (result.wasCustom) return { kind: "typed", text: result.answer };
		return { kind: result.answer === SAVE ? "save" : "no" };
	} catch { return { kind: "noui" }; }
}

/** What the asking agent gets back when brook typed instead of choosing. */
const typedText = (id: string, text: string) => `Not saved: brook answered in his own words instead of Save. Nothing was written. Read his reply and act on it (discuss, change the proposal and ask again, or drop it):\nbrook on proposal ${id}: ${text}`;

const noUiText = "Not saved: this session cannot ask brook (no UI). Nothing was written. Ask brook in your reply, with the exact lines; do not retry or work around this.";
const declinedText = "Not saved: brook chose Don't save. Nothing was written; do not retry.";

/** A change to brook's memory: show him the exact lines, write only on Save. Returns what the asking agent is told. */
export async function askMemoryEdit(ctx: unknown, q: { id: string; dir: string; by: string; add: string[]; remove: string[]; events?: unknown }): Promise<string> {
	const by = q.by || "4u", c = previewMemoryEdit(q.dir, "index", q.add, q.remove, by);
	if (!c) return "Nothing to save: already there, or the lines to remove were not found.";
	const lines = [...c.removed.map(l => `- ${l}`), ...c.added.map(l => `+ ${l}`)].join("\n");
	const a = await askBrook(ctx, { id: q.id, question: `${by} wants to remember this in brook memory. Save it?`, context: lines, events: q.events });
	if (a.kind === "noui") return noUiText;
	if (a.kind === "typed") return typedText(q.id, a.text);
	if (a.kind === "no") return declinedText;
	saveMemoryEdit(q.dir, "index", q.add, q.remove, by);
	return `Saved to brook memory:\n${lines}`;
}
