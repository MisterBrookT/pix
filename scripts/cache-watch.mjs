#!/usr/bin/env node
// Daily cache check (brook 11-09), run by mackit's `cache-watch` service. Reads what plugins/shared/cache-watch.ts records, prints one line,
// and writes it to cache-watch.txt for the footer's health slot and the weekly 4u review.
// Exit 3 when a session had more than 2 prompt changes that day or cache writes over 20% of its cache reads; else 0, and the line is cleared.
// Usage: node scripts/cache-watch.mjs [YYYY-MM-DD]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { phiStore } from "../plugins/account/phi-host.ts";
import { bindAccountHost, kvGet, logRead } from "../plugins/account/store.ts";
import { cacheLinePath, dayOf } from "../plugins/shared/cache-watch.ts";
import { hasPhi } from "../plugins/shared/phi-home.ts";

if (hasPhi()) bindAccountHost(phiStore());
const day = process.argv[2] ?? dayOf(Date.now()), daily = kvGet("cache-daily", {})[day] ?? {};
const bySession = new Map();
for (const { data: e } of logRead("cache-event")) {
	if (e?.type !== "prompt-changed" || dayOf(Date.parse(e.time)) !== day) continue;
	const s = bySession.get(e.session) ?? { n: 0, sections: new Map() };
	s.n++; s.name = e.name;
	for (const x of e.sections ?? []) s.sections.set(x, (s.sections.get(x) ?? 0) + 1);
	bySession.set(e.session, s);
}
const bad = [];
for (const s of bySession.values()) if (s.n > 2) {
	const top = [...s.sections].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k).join(", ");
	bad.push(`${s.name} prompt changed ${s.n}x today${top ? `, ${top}` : ""}`);
}
for (const [id, s] of Object.entries(daily)) {
	if (bySession.get(id)?.n > 2) continue; // one complaint per session
	if (s.cacheRead > 0 ? s.cacheWrite > 0.2 * s.cacheRead : s.cacheWrite > 0) bad.push(`${s.name} cache writes ${s.cacheRead ? Math.round(100 * s.cacheWrite / s.cacheRead) + "% of reads" : "with no reads"}`);
}
const out = cacheLinePath();
if (!bad.length) { rmSync(out, { force: true }); console.log("cache: ok"); }
else {
	const line = `cache: ${bad.join("; ")}`;
	mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, line + "\n");
	console.log(line);
	process.exitCode = 3; // not 1: Node ends with 1 when the script itself crashes
}
