// Plain Pi with no Claude Code or Codex CLI login: use the login Pi itself holds (its /login). Pi's built-in provider sends the request and
// renews the login under Pi's own lock; nothing here reads a refresh token or writes auth.json. Subscription logins only: an API key costs
// money for each request, so it is never picked up silently. Never used under phi, nor with an account list of one's own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createAssistantMessageEventStream, type ApiKeyAuth } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentHome } from "./phi-home.ts";
import { quiet } from "./stale.ts";

type Registry = ExtensionContext["modelRegistry"];
type Stream = Registry["streamSimple"];

/** Events of Pi's provider, carrying our provider's name. */
export const relabel = <T extends object>(ev: T, provider: string): T => {
	const e = ev as Record<string, unknown>;
	for (const k of ["partial", "message", "error"]) if (e[k] && typeof e[k] === "object") e[k] = { ...e[k], provider };
	return ev;
};

/** `native`: Pi's built-in provider. `alone`: no phi and no account list, so its login may be used. */
export function piLogin(pi: ExtensionAPI, native: string, alone: () => boolean) {
	let registry: Registry | undefined, handed: string | undefined;
	pi.on?.("session_start", (_e, ctx) => { registry = ctx.modelRegistry; });
	const stored = (): boolean => { try { return JSON.parse(readFileSync(join(agentHome(), "auth.json"), "utf8"))[native]?.type === "oauth"; } catch { return false; } };
	return {
		/** Our own check first; Pi's login only when that finds none. */
		auth: (own: ApiKeyAuth): ApiKeyAuth => ({
			...own,
			check: async i => await own.check!(i) ?? (alone() && stored() ? { type: "api_key", source: "Pi" } : undefined),
			resolve: async i => {
				if (!alone() || !stored() || await own.check!(i)) return own.resolve(i);
				handed = await registry?.getApiKeyForProvider(native);
				if (!handed) throw new Error(`Pi's ${native} login is not usable. Sign in again with /login.`);
				return { auth: { apiKey: handed }, source: "Pi" };
			},
		}),
		/** A request that `auth` gave Pi's login goes to Pi's provider, any other to ours. */
		stream: (own: Stream): Stream => (model, context, options) => {
			if (!registry || !handed || options?.apiKey !== handed) return own(model, context, options);
			const target = registry.find(native, model.id), out = createAssistantMessageEventStream(), { apiKey: _ours, ...rest } = options;
			void quiet(async () => {
				if (!target) { out.push({ type: "error", reason: "error", error: failed(model, `Pi's ${native} provider has no model ${model.id}`) }); out.end(); return; }
				// Earlier answers carry our provider's name; under Pi's they keep their thinking.
				const messages = context.messages.map(m => m.role === "assistant" && m.provider === model.provider ? { ...m, provider: native } : m);
				for await (const ev of registry!.streamSimple(target, { ...context, messages }, rest)) out.push(relabel(ev, model.provider));
				out.end();
			});
			return out;
		},
	};
}
const failed = (model: Parameters<Stream>[0], text: string) => ({
	role: "assistant" as const, content: [], api: model.api, provider: model.provider, model: model.id, stopReason: "error" as const, errorMessage: text, timestamp: Date.now(),
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
});
