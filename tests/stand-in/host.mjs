// A page server for pix's own parts, without phi: the page (page.mjs), the parts' routes and their events. It lends a part what
// `HubContext` in plugins/shared/hub-plugin.ts names, and asks for the token as a real one must.
import { createServer } from "node:http";
import { buildPage, ownPieces } from "./page.mjs";

/** -> { port, url, sessions, queued, notes, pushed, publish, close }. `plugins`: HubPlugin[]. `sessions`: HubLiveSession[]. */
export async function startHost({ plugins = [], sessions = [], token = "stand-in-token", pieces } = {}) {
	const page = buildPage(pieces ?? await ownPieces()), phones = new Set(), queued = [], notes = [], pushed = [];
	const live = id => sessions.some(s => s.id === id), send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	const publish = (event, data) => { for (const res of phones) send(res, event, data); };
	const rows = () => sessions.map(s => Object.assign({}, s, ...parts.map(p => p.summary?.(s.id)), ...parts.map(p => p.session?.(s.id, {}))));
	const parts = plugins.map(make => make({
		publish, liveSessions: () => sessions, notify: m => { pushed.push(m); }, refreshSession: () => publish("sessions", rows()),
		queue: (session, text) => live(session) && !!queued.push({ session, text }), note: (session, text) => live(session) && !!notes.push({ session, text }),
	}));
	const answer = async (req, res) => {
		const url = new URL(req.url, "http://host"), json = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
		if (!url.pathname.startsWith("/api/")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(page); }
		if (req.headers.authorization !== `Bearer ${token}` && !(url.pathname === "/api/events" && url.searchParams.get("token") === token)) return json(401, { error: "Unauthorized" });
		if (url.pathname === "/api/events") {
			res.writeHead(200, { "content-type": "text/event-stream" }); phones.add(res); req.on("close", () => phones.delete(res));
			send(res, "sessions", rows());
			for (const p of parts) for (const [event, data] of p.initial?.() ?? []) send(res, event, data);
			return;
		}
		const body = async () => { let text = ""; for await (const chunk of req) text += chunk; return text ? JSON.parse(text) : {}; };
		for (const p of parts) { const r = await p.route?.(req.method, url.pathname + url.search, body); if (r) return json(r.status, r.body); }
		json(404, { error: "Not found" });
	};
	const server = createServer((req, res) => answer(req, res).catch(e => { if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e?.message ?? e) })); }));
	await new Promise(done => server.listen(0, "127.0.0.1", done));
	const port = server.address().port;
	return { port, url: `http://127.0.0.1:${port}/#token=${token}`, sessions, queued, notes, pushed, publish, close: async () => { for (const p of parts) p.close?.(); server.closeAllConnections(); await new Promise(done => server.close(done)); } };
}
