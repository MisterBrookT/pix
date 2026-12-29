// @area models @speed commit
// tools 2026-12-28 (accounts are phi's): "standalone falls back to native Pi auth". Plain Pi without a Claude Code or Codex CLI login uses the
// login Pi holds, sent by Pi's own provider. Under phi, or with an account list of one's own, it never does. Pi's real registry, a local server.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const home = mkdtempSync(join(tmpdir(), "pi-own-")), agent = join(home, "agent"), auth = join(agent, "auth.json"), own = join(agent, "extensions/account/config.json");
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN", "PI_ANTHROPIC_API_KEY", "PHI_ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[k];
Object.assign(process.env, { HOME: home, PI_CODING_AGENT_DIR: agent, PHI_HOME: join(home, "phi"), PHI_AGY: "" });
mkdirSync(join(agent, "extensions/account"), { recursive: true });
test.after(() => rmSync(home, { recursive: true, force: true }));
const { noClaudeLogin } = await import("../pi-anthropic/fake-claude-login.mjs"); noClaudeLogin(home);
const { ModelRegistry, ModelRuntime } = await import("@earendil-works/pi-coding-agent");
const { bindAccountHost } = await import("../../plugins/account/store.ts");
const providers = { "pi-anthropic": (await import("../../plugins/pi-anthropic/index.ts")).default, "pi-codex": (await import("../../plugins/pi-codex/index.ts")).default };

const PI = "sk-ant-oat01-fake-pi-login", jwt = `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 9999, "https://api.openai.com/auth": { chatgpt_account_id: "acct" } })).toString("base64url")}.s`;
const oauth = access => ({ type: "oauth", access, refresh: "fake-refresh", expires: Date.now() + 3_600_000 });
const SSE = [
	{ type: "message_start", message: { id: "m", usage: { input_tokens: 1, output_tokens: 0 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } }, { type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }, { type: "message_stop" },
].map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

/** Pi with these saved logins and our provider, as Pi starts it. */
async function pi(t, name, saved) {
	const sent = [], server = http.createServer((req, res) => { req.resume(); req.on("end", () => { sent.push([req.url, req.headers.authorization]); if (name === "pi-codex") { res.writeHead(400); res.end("{\"detail\":\"seen\"}"); return; } res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(SSE); }); });
	await new Promise(r => server.listen(0, "127.0.0.1", r)); t.after(() => { server.closeAllConnections(); server.close(); });
	const at = `http://127.0.0.1:${server.address().port}`, models = join(home, "models.json");
	writeFileSync(auth, JSON.stringify(saved), { mode: 0o600 }); writeFileSync(models, JSON.stringify({ providers: { anthropic: { baseUrl: at }, "openai-codex": { baseUrl: at } } }));
	const runtime = await ModelRuntime.create({ authPath: auth, modelsPath: models, refreshOnCreate: false }), registry = new ModelRegistry(runtime), started = [];
	await providers[name]({ on: (e, f) => { if (e === "session_start") started.push(f); }, events: { on() {}, emit() {} }, registerProvider: p => registry.registerProvider(p) });
	for (const f of started) f({}, { modelRegistry: registry });
	const model = registry.find(name, name === "pi-codex" ? registry.getAll().find(m => m.provider === "openai-codex").id : "claude-opus-5-5");
	const ask = async () => { let last; for await (const e of registry.streamSimple(model, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }, { transport: "sse", maxRetries: 0 })) last = e; return last; };
	return { registry, sent, ask };
}

test("Claude: no Claude Code login, so the request goes out on Pi's own; its file is not written", async t => {
	const p = await pi(t, "pi-anthropic", { anthropic: oauth(PI) }), before = readFileSync(auth, "utf8"), last = await p.ask();
	assert.equal(last.type, "done", JSON.stringify(last)?.slice(0, 400)); assert.equal(last.message.provider, "pi-anthropic", "the session keeps our name");
	assert.deepEqual(p.sent.map(x => x[1]), [`Bearer ${PI}`]); assert.equal(readFileSync(auth, "utf8"), before);
	assert.equal(await p.registry.getApiKeyForProvider("pi-anthropic"), PI, "web search asks for it this way");
});

test("Codex: no Codex CLI login, so the request goes out on Pi's own", async t => {
	const p = await pi(t, "pi-codex", { "openai-codex": oauth(jwt) }); await p.ask();
	assert.ok(p.sent.length); assert.ok(p.sent.every(x => x[1] === `Bearer ${jwt}`));
});

test("an API key saved in Pi costs money: it is not used; nor is anything when Pi has no login", async t => {
	for (const saved of [{ anthropic: { type: "api_key", key: "sk-paid" } }, {}]) { const p = await pi(t, "pi-anthropic", saved); assert.equal((await p.ask()).type, "error"); assert.deepEqual(p.sent, []); }
});

test("with an account list of one's own, or under phi, Pi's login is left alone", async t => {
	writeFileSync(own, JSON.stringify({ accounts: [{ id: "a", configDir: join(home, "none") }] })); t.after(() => { rmSync(own, { force: true }); bindAccountHost({}); });
	let p = await pi(t, "pi-anthropic", { anthropic: oauth(PI) }); assert.equal((await p.ask()).type, "error"); assert.deepEqual(p.sent, []);
	rmSync(own); bindAccountHost({ accounts: () => [{ id: "own", label: "own" }] });
	for (const [name, saved] of [["pi-anthropic", { anthropic: oauth(PI) }], ["pi-codex", { "openai-codex": oauth(jwt) }]]) { p = await pi(t, name, saved); assert.equal((await p.ask()).type, "error", name); assert.deepEqual(p.sent, [], name); }
});
