// Stand-in for the network of `accounts.mjs check` on a Codex account: node --import this file. It replaces fetch in that process, so
// nothing leaves the Mac and the command itself has no test switch. The proxy variables must be unset (then the command uses fetch).
// FAKE_CODEX names a file: {usage: {status, body}, token: {status, body}} in; an answer that is missing fails like a dead network.
// Each call is one line in <file>.calls: which one, and the login it carried. Any other address throws.
import { appendFileSync, readFileSync } from "node:fs";

const file = process.env.FAKE_CODEX, KNOWN = { "https://chatgpt.com/backend-api/wham/usage": "usage", "https://auth.openai.com/oauth/token": "token" };
globalThis.fetch = async (url, init = {}) => {
	const name = KNOWN[String(url)], headers = new Headers(init.headers);
	if (!name) throw new Error(`fake-codex-fetch: unexpected address ${url}`);
	appendFileSync(`${file}.calls`, `${JSON.stringify({ name, auth: headers.get("authorization"), account: headers.get("chatgpt-account-id"), refresh: name === "token" ? new URLSearchParams(String(init.body)).get("refresh_token") : null })}\n`);
	const answer = JSON.parse(readFileSync(file, "utf8"))[name];
	if (!answer) throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
	return Response.json(answer.body ?? {}, { status: answer.status });
};
