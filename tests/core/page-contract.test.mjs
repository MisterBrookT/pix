// @area core @speed pr
// package.json pixInterface.page lists everything pix's page pieces take from the page they are put in, so that page's own
// tests can check it still has them. The list is worked out from the code here: a new use, or one that is gone, fails.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";

const { Linter } = createRequire(import.meta.url)("eslint");
const root = new URL("../../", import.meta.url), jiti = createJiti(import.meta.url);
const pieces = { js: [], css: [] };
for (const p of readdirSync(new URL("plugins/", root))) {
	const file = new URL(`plugins/${p}/web.ts`, root);
	if (!existsSync(file)) continue;
	const { web } = await jiti.import(file.pathname);
	for (const kind of ["js", "css"]) pieces[kind].push(...(web[kind] ?? []));
}
const js = pieces.js.map(p => p.text).join("\n;\n");
const css = pieces.css.map(p => p.text).join("\n");
const found = (re, text = js) => [...new Set([...text.matchAll(re)].map(m => m[1]))].sort();

/** What every browser has; the rest of the free names must come from the page. `open` is the page's own (it opens a session), so it is not here. */
const BROWSER = ["window", "document", "localStorage", "location", "history", "sessionStorage", "getComputedStyle", "matchMedia", "requestAnimationFrame", "cancelAnimationFrame", "innerWidth", "innerHeight", "addEventListener", "removeEventListener", "alert", "prompt", "caches", "CSS", "Image", "ResizeObserver", "MutationObserver", "IntersectionObserver", "visualViewport", "devicePixelRatio"];
function pageNames() {
	const known = Object.fromEntries([...BROWSER, ...Object.getOwnPropertyNames(globalThis)].map(n => [n, "readonly"]));
	const out = new Linter({ configType: "flat" }).verify(js, [{ languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: known }, rules: { "no-undef": ["error", { typeof: true }] } }]);
	const broken = out.find(m => m.fatal);
	assert.equal(broken, undefined, `the joined page script does not parse: ${broken?.message}`);
	return [...new Set(out.filter(m => m.ruleId === "no-undef").map(m => /'([^']+)' is not defined/.exec(m.message)[1]))].sort();
}
function pageIds() {
	const own = new Set([...found(/\bid="([\w-]+)"/g), ...found(/\.id='([\w-]+)'/g), ...found(/inspSection\('[^']*','[^']*','([\w-]+)'/g)]);
	return found(/\$\(['"]([\w-]+)['"]\)/g).filter(id => !own.has(id));
}
/** Style variables pix's pieces read and never set. Not needed from the page: one that always has a fallback (the closing
 *  bracket does not follow the name), a name completed in code ("--palette-hue-" + i, set by foryou's colours), and --h, which
 *  only the styles of old 4u cards read; nothing draws those. */
function pageVars() {
	const all = `${css}\n${js}`, own = new Set([...found(/(--[\w-]+)\s*:/g, all), "--h"]);
	return found(/var\(\s*(--[\w-]*\w)\s*\)/g, all).filter(v => !own.has(v));
}

test("package.json names exactly what pix's page pieces take from the page", () => {
	const { page } = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).pixInterface;
	assert.deepEqual(page, {
		names: pageNames(),
		ids: pageIds(),
		hooks: found(/hooks\.on\(['"]([\w-]+)['"]/g).filter(h => !found(/hooks\.run\(['"]([\w-]+)['"]/g).includes(h)),
		vars: pageVars(),
		after: [...new Set([...pieces.js, ...pieces.css].map(p => p.after))].sort(),
	});
});
