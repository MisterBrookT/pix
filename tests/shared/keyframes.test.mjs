// @area ui-phone @speed commit
// phi 2026-12-28: pix's CSS loads after phi's. A second `@keyframes spin` here replaced phi's mended one, and brook's working mark
// drifted out of sight. In WebKit a motion that leaves out its start takes it again from where the thing is at each colour change.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const PLUGINS = join(import.meta.dirname, "../../plugins");
/** pix's own plugin files; phi's are links here. */
const files = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.isFile() && /\.(ts|js|css|html)$/.test(e.name) ? [join(d, e.name)] : []);
/** Every motion in a text: its name and its steps. */
const motions = text => [...text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(m => ({ name: m[1], steps: [...m[2].matchAll(/([^{}]+)\{/g)].flatMap(s => s[1].split(",").map(x => x.trim())) }));
/** The motions phi defines (phi #446). */
const PHI_OWNS = ["pulse", "pulse-wait", "spin", "web-turn", "comet", "breathe", "phiSwap", "phiFade", "steam"];
const wrong = text => motions(text).filter(m => PHI_OWNS.includes(m.name) || !m.steps.some(s => s === "from" || s === "0%") || !m.steps.some(s => s === "to" || s === "100%")).map(m => m.name);

test("the rule itself: a motion needs a start and an end, and may not take phi's name", () => {
	assert.deepEqual(wrong("@keyframes a{to{opacity:0}} @keyframes b{50%{opacity:0}} @keyframes c{from{opacity:0}}"), ["a", "b", "c"]);
	assert.deepEqual(wrong("@keyframes a{from{opacity:0}to{opacity:1}} @keyframes b{0%, 100%{opacity:1}50%{opacity:0}}"), []);
	assert.deepEqual(wrong("@keyframes spin{from{rotate:0deg}to{rotate:360deg}}"), ["spin"]);
});

test("every @keyframes in pix has its start and end, and none replaces phi's", () => {
	const all = files(PLUGINS); assert.ok(all.length > 100, "the files were found");
	assert.deepEqual(all.flatMap(f => wrong(readFileSync(f, "utf8")).map(n => `${f.slice(PLUGINS.length + 1)}: ${n}`)), []);
});
