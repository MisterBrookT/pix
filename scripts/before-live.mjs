// A script of the user's own, ~/.pix/before-live, that looks at a built version before the follower switches to it: it gets the
// version's folder. Report only: whatever it says, also nothing, the version goes live. No setting in config.json names it: an
// older version refuses a config with a key it does not know, so going back would lose every setting (2027-01-02).
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIMIT_MS = 180_000, END_MS = 10_000; // after the limit it may clean up before it is killed

/** Signal a process group. -> is it there? */
function end(group, signal) { try { process.kill(-group, signal); return true; } catch { return false; } }

/** Its line for the log: a good or bad answer in full, else only the last thing it said. */
function line(code, late, said, ms) {
	const last = said.at(-1) ?? "it said nothing", all = said.join(" | ") || last, took = `${Math.round(ms / 1000)} s`;
	if (late) return `broken, no answer after ${took}: ${last}`;
	return code === 0 ? `good, ${took}: ${all}` : code === 3 ? `bad, ${took}: ${all}` : `broken, ${took}, exit ${code}: ${last}`;
}

/** -> one line: "good", "bad" (exit 3) or "broken" (it could not find out: a crash, no such script, the limit), and its own last words. */
export async function beforeLive(script, dir, { limit = LIMIT_MS, grace = END_MS } = {}) {
	const tmp = mkdtempSync(join(tmpdir(), "pix-before-")), file = join(tmp, "out"), fd = openSync(file, "w"), start = Date.now();
	let late = false, timer, group;
	try {
		const code = await new Promise((done, fail) => {
			// A group of its own, so the limit ends all of it. Output goes to a file: a child that stays must not hold the follower.
			const child = spawn(script, [dir], { detached: true, stdio: ["ignore", fd, fd] });
			group = child.pid; timer = setTimeout(() => { late = true; end(group, "SIGTERM"); }, limit);
			child.once("error", fail); child.once("exit", (n, signal) => done(n ?? signal));
		});
		for (const stop = Date.now() + grace; late && end(group, 0) && Date.now() < stop;) await new Promise(r => setTimeout(r, 50));
		const said = readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
		return line(code, late, said, late ? limit : Date.now() - start).slice(0, 400);
	} catch (e) { return `broken: ${String(e?.message ?? e).split("\n")[0]}`.slice(0, 400); } finally {
		clearTimeout(timer); if (group) end(group, "SIGKILL"); // whatever it left
		closeSync(fd); rmSync(tmp, { recursive: true, force: true });
	}
}
