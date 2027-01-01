// @area tools @speed commit
// @passes-on-base a guard: the loop it stops was made and removed in one PR (2027-01-02, step 4)
// phi loads each plugin's config.ts before anything else of pix. One that reaches the config reader, which lists them all, is an
// import loop: phi then does not start, and pix alone does not notice.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import test from "node:test";
import { promisify } from "node:util";

const plugins = new URL("../../plugins/", import.meta.url), run = promisify(execFile);
const files = readdirSync(plugins, { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== "shared").map(d => new URL(`${d.name}/config.ts`, plugins)).filter(u => existsSync(u));

test("each plugin's config part loads as the first file of a process", async () => {
	assert.ok(files.length > 5);
	const bad = await Promise.all(files.map(u => run(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(u.href)})`]).then(() => undefined, e => `${u.pathname.split("/").at(-2)}: ${/^\w*Error.*/m.exec(e.stderr)?.[0]}`)));
	assert.deepEqual(bad.filter(Boolean), []);
});
