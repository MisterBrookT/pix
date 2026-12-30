#!/usr/bin/env node
// brook 11-20: average and highest CPU % and memory per session over the last hour and day (plugins/health/usage-store.ts, a row a minute).
import { logRead } from "../plugins/shared/phidb.ts";

const avg = l => l.reduce((a, x) => a + x, 0) / l.length, mb = n => `${String(Math.round(n)).padStart(5)}MB`, pct = n => `${n.toFixed(1).padStart(6)}%`;
for (const [label, ms] of [["last hour", 3_600_000], ["last day", 86_400_000]]) {
	const by = Map.groupBy(logRead("proc-usage", Date.now() - ms).map(r => r.data), r => `${r.name || r.session || "?"}${r.child ? " (sub)" : ""} pid ${r.pid}`);
	console.log(`\n${label}: ${by.size} processes\ncpu avg  cpu max  rss avg  rss max  n    session`);
	const rows = [...by].map(([who, l]) => { const cpu = l.map(r => r.cpu), rss = l.map(r => r.rss); return { who, n: l.length, cpu: avg(cpu), cpuMax: Math.max(...cpu), rss: avg(rss), rssMax: Math.max(...rss) }; });
	for (const r of rows.sort((a, b) => b.cpu - a.cpu)) console.log(`${pct(r.cpu)}  ${pct(r.cpuMax)}  ${mb(r.rss)}  ${mb(r.rssMax)}  ${String(r.n).padEnd(4)} ${r.who}`);
}
