// @area tools @speed pr
// @passes-on-base only the cases about phi's server went; what is left of launchPi did not change
// pi-x starts Pi sessions itself, so chat alerts, `session start` and agents work with only Pi installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { testTmux } from "../helpers/tmux-socket.mjs";
import { launchPi, piCommand } from "../../plugins/shared/launch.ts";

const skip = spawnSync("tmux", ["-V"]).status !== 0 && "tmux is not installed";
const wait = async (ok, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (ok()) return true; return ok(); };

test("launchPi starts the server and a detached Pi with its folder, env, name and prompt", { skip }, async t => {
	const { socket, tmux } = testTmux(t), dir = realpathSync(mkdtempSync(join(tmpdir(), "pix-launch-"))), out = join(dir, "out.json"), path = process.env.PATH;
	writeFileSync(join(dir, "pi"), `#!/usr/bin/env node\nconst fs = require("node:fs"), out = ${JSON.stringify(out)};\nfs.writeFileSync(out + ".tmp", JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), passed: process.env.LAUNCH_TEST, flags: process.execArgv })); fs.renameSync(out + ".tmp", out); setTimeout(() => {}, 60_000);\n`);
	chmodSync(join(dir, "pi"), 0o755);
	process.env.PATH = `${dir}${delimiter}${path}`;
	t.after(() => { process.env.PATH = path; rmSync(dir, { recursive: true, force: true }); });
	await launchPi(dir, { socket, name: "a.b", prompt: "it's \"$HOME\" time", sessionId: "id-1", env: { LAUNCH_TEST: "yes" } });
	assert.ok(await wait(() => existsSync(out)), "Pi started");
	const got = JSON.parse(readFileSync(out, "utf8"));
	assert.deepEqual(got.args, ["--session-id", "id-1", "--name", "a.b", "it's \"$HOME\" time"], "the prompt arrives as one untouched argument");
	assert.equal(got.cwd, dir);
	assert.equal(got.passed, "yes");
	assert.ok(got.flags.includes("--max-old-space-size=1792"));
	tmux("has-session", "-t", "=a_b");
	assert.match(String(tmux("show-options", "-g", "exit-empty")), /off/, "the server stays up when its last session ends");
	await assert.rejects(launchPi(dir, { socket, name: "a.b" }), /tmux exited with/, "a taken name is an error, not a silent no-op");
});

test("resuming a session names its file", () => {
	assert.match(piCommand({ session: "/s/x y.jsonl" }), /"\$\(command -v pi\)" --session '\/s\/x y\.jsonl'$/);
});
