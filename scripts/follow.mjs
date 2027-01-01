#!/usr/bin/env node
// Follow main: a new commit goes live by itself, with the same scripts/update.mjs a person runs (build, check, switch).
// Only with `knobs.update.follow` true. launchd (scripts/dev.brook.pix-follow.plist) starts one look every 30 s, never two at once.
// - A commit is taken once. After `update.mjs --back` the version stays back until main has a newer commit.
// - When all that moved since the live version is tests, docs or lists CI reads, nothing is installed and no session reloads.
//   When git cannot say what moved, the next looks ask again; after ASKS of them the commit is installed. The log says why.
// - When there is a script ~/.pix/before-live, it looks at the built version first (before-live.mjs). Report only: its answer is
//   logged and the version goes live. Going back and an update by hand never run it, and it does not hold the update lock.
// - A commit that fails twice is left alone and its owner is told once; the version before stays live.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeLive } from "./before-live.mjs";
import { notReadLive } from "./not-read-live.mjs";
import { lookPin, realPin } from "./pi-pin.mjs";
import { pixHome } from "../plugins/shared/phi-home.ts";
import { resolveCommit } from "./update.mjs";

const REPO = "https://github.com/MisterBrookT/pix.git", TRIES = 2, ASKS = 4, UPDATE_MS = 20 * 60_000;

/** The files that differ between the live commit and `sha`. Throws when git cannot tell. */
export function movedFiles(home, live, sha, repo) {
	resolveCommit(home, sha, repo);
	return execFileSync("git", ["-C", join(home, "repo.git"), "diff", "--no-renames", "--name-only", "-z", live, sha], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
}

/** The files that moved; undefined = git cannot say yet, ask at the next look; [] after ASKS of them, so it is installed. */
function whatMoved(d, live, sha, s) {
	try { return d.moved(live, sha); } catch (e) {
		const asked = (s.unsure === sha ? s.asked : 0) + 1, lines = String(e.stderr || e.message).trim().split("\n"), err = (lines.find(l => /^(fatal|error):/.test(l)) ?? lines[0]).slice(0, 300);
		d.log(`${sha.slice(0, 12)}: git cannot say what moved since ${live}, look ${asked} of ${ASKS}: ${err}`);
		if (asked >= ASKS) return [];
		d.save({ ...s, unsure: sha, asked });
	}
}

/** Build `sha`, let the user's script look at it, log its answer. -> what ends this look: a failed build {code, out}, or a word. */
async function lookFirst(d, live, sha) {
	if (!d.hasBefore()) return;
	const built = d.build(sha); if (built.code !== 0) return built;
	let said; try { said = await d.before(sha); } catch (e) { said = `broken: ${String(e?.message ?? e).split("\n")[0]}`; }
	d.log(`${sha.slice(0, 12)} check before live: ${said}`);
	if (!d.enabled()) return "off";
	// Someone went back or switched by hand meanwhile: that stays, until main moves again.
	if (d.live() !== live) { d.save({ seen: sha }); d.log(`${sha.slice(0, 12)} not installed: the live version was changed by hand during the check`); return "changed by hand"; }
}

/** One look. `d` = the outside world (real() below). State: {seen: the last commit dealt with, sha + tries: the one failing now}. */
export async function look(d) {
	if (!d.enabled()) return "off";
	const live = d.live(); if (!live) return "nothing installed yet";
	const sha = d.newest(), s = d.load();
	if (sha.startsWith(live)) { if (s.seen !== sha) d.save({ seen: sha }); return "up to date"; }
	if (s.seen === sha) return "dealt with";
	const moved = whatMoved(d, live, sha, s); if (!moved) return "cannot tell";
	if (notReadLive(moved)) { d.save({ seen: sha }); d.log(`${sha.slice(0, 12)} changes only tests, docs or lists that CI reads; ${live} stays`); return "no release"; }
	const first = await lookFirst(d, live, sha); if (typeof first === "string") return first;
	const r = first ?? d.update(sha), text = r.out.trim();
	if (r.code === 0) {
		d.save({ seen: sha }); d.log(`${sha.slice(0, 12)} is live\n${text}`);
		const half = text.split("\n").filter(l => /\bNOT\b/.test(l)); // live, but the hub or the 4u service did not follow
		if (half.length) await d.tell(sha, `pix ${sha.slice(0, 12)} is live, but: ${half.join(" ")}`);
		return "updated";
	}
	if (/another update is running/.test(text)) return "busy";
	const tries = (s.sha === sha ? s.tries : 0) + 1, why = text.split("\n").at(-1).slice(0, 400);
	d.log(`${sha.slice(0, 12)} failed, try ${tries}: ${why}`);
	if (tries < TRIES) { d.save({ ...s, sha, tries }); return "failed"; }
	// Told first: when that fails, the next look tries again.
	await d.tell(sha, `pix ${sha.slice(0, 12)} did not go live, ${live} stays: ${why}`);
	d.save({ seen: sha }); return "given up";
}

async function real() {
	const home = pixHome(), file = join(home, "follow.json"), here = dirname(fileURLToPath(import.meta.url));
	const { readConfig } = await import("../plugins/shared/config.ts");
	const run = (...a) => { const r = spawnSync(process.execPath, [join(here, "update.mjs"), ...a], { encoding: "utf8", timeout: UPDATE_MS, env: { ...process.env, PIX_FOLLOW: "1" } }); return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}` }; };
	const before = join(home, "before-live"); // a link to a script that is gone counts: its line then says so
	return {
		hasBefore: () => !!lstatSync(before, { throwIfNoEntry: false }), build: sha => run("--build", sha), before: sha => beforeLive(before, join(home, "releases", sha.slice(0, 12))),
		enabled: () => readConfig().knobs.update.follow,
		live: () => { try { return basename(realpathSync(join(home, "live"))); } catch { return undefined; } },
		newest: () => execFileSync("git", ["ls-remote", process.env.PIX_REPO || REPO, "refs/heads/main"], { encoding: "utf8", timeout: 20_000 }).split("\t")[0],
		moved: (live, sha) => movedFiles(home, live, sha),
		load: () => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {},
		save: s => { mkdirSync(home, { recursive: true }); writeFileSync(`${file}.new`, JSON.stringify(s)); renameSync(`${file}.new`, file); },
		update: sha => run(sha),
		tell: (sha, text) => alertOwner("pix-follow", `pix-update:${sha.slice(0, 12)}`, text),
		log: m => console.log(`[follow ${new Date().toISOString()}] ${m}`),
	};
}
async function alertOwner(from, key, text) {
	const { deliverAlert } = await import("../plugins/chat/alert.ts"), { readOwners, repoOwner } = await import("../plugins/health/owners.ts");
	await deliverAlert({ to: repoOwner(readOwners(), "pix"), from, key, text });
}
/** The Pi the tests run on (pi-pin.mjs), after the look at main: a problem there never holds an update. */
async function pin() {
	const { readConfig } = await import("../plugins/shared/config.ts");
	return lookPin(realPin({ repo: REPO, home: pixHome(), enabled: () => readConfig().knobs.update.pin,
		tell: (url, text) => alertOwner("pi-pin", `pi-pin:${url}`, text), log: m => console.log(`[pi-pin ${new Date().toISOString()}] ${m}`) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
	const failed = name => e => { console.error(`[${name} ${new Date().toISOString()}] ${String(e.message ?? e).split("\n")[0]}`); process.exitCode = 1; };
	await real().then(look).catch(failed("follow"));
	await pin().catch(failed("pi-pin"));
}
