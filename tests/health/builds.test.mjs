// @area health @speed commit
// @passes-on-base 2027-01-02: a row no code reads any more left its case
// brook 2027-01-01: they go to the one receiver of Health's alerts (flow-one-receiver); whose PR it is, is a hint (`likely`), by the rule below.
// brook 2026-12-30 ("health alerts are too frequent"): each build alert goes to one session: the one that opened the PR, else the
// repo's owner in owners.json, else the lead. This replaces "the owning session and its lead" below.
// brook 2026-12-21 (root-causes item 3, "A red build is loud"): "A PR red or blocked for 15 min, or a release the check
// refused, sends one chat line to the owning session and its lead, once per state change ... A PR with no known owner
// goes to the area's meta." build-scan.ts decides states; builds.ts routes and stores. Scan and alert injected.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
process.env.PHI_HOME = mkdtempSync("/tmp/phi-builds-");
const { buildsRun, likely, STATE } = await import("../../plugins/health/builds.ts");
const { kvGet, kvSet } = await import("../../plugins/shared/phidb.ts");

test("build scans use the app and extension repositories, not the config repo", async () => {
	const { DEV_REPOS } = await import("../../plugins/health/dev-repos.ts");
	assert.deepEqual(DEV_REPOS.map(r => r.slug), ["MisterBrookT/phi", "MisterBrookT/pix"], "public defaults; the user adds their own in knobs.dev.repos");
	let scanned;
	await buildsRun({ everyMs: 0, now: 0, scan: async ({ repos }) => { scanned = repos; return {}; } });
	assert.deepEqual(scanned, ["MisterBrookT/phi", "MisterBrookT/pix"]);
});

test("a scan stored before 2026-12-30, with phi's refused release in it, keeps its PR rows and loses the rest", async () => {
	const { scanBuilds } = await import("../../plugins/health/build-scan.ts"), row = { state: "sha3:DIRTY:DIRTY", since: 0, sent: true }, said = [];
	const gh = async () => [{ number: 3, headRefOid: "sha3", mergeable: "CONFLICTING" }];
	assert.deepEqual(await scanBuilds({ repos: ["o/r"], previous: { "o/r#3": row, refused: "abc", reported: true }, notify: async a => { said.push(a); }, now: 3_600_000, gh, owner: () => "s1" }), { "o/r#3": row });
	assert.deepEqual(said, []);
});

const nameOf = async id => id === "s1" ? "dev-loop" : undefined;

const owners = { lead: "main", repos: { phi: "phi-dev", pix: "pix-dev", site: "web" }, checks: {}, skip: [], atOnce: 1, asks: {} };
const heard = (a, repos) => likely({ kind: "red", text: "x", ...a }, nameOf, () => owners, repos);

test("whose a stuck PR probably is: its session's, else the repo's owner's, else the lead's", async () => {
	assert.equal(await heard({ repo: "MisterBrookT/phi", owner: "s1" }), "dev-loop", "no copy to its lead or to the repo's owner");
	assert.equal(await heard({ repo: "MisterBrookT/phi" }), "phi-dev", "a bot's PR has no session");
	assert.equal(await heard({ repo: "MisterBrookT/pi-x", owner: "gone" }), "pix-dev", "a session nobody knows, and the repo's old name");
	assert.equal(await heard({ repo: "o/website" }, () => [{ name: "site", slug: "o/website" }]), "web", "listed under its name in knobs.dev.repos");
	assert.equal(await heard({ repo: "o/unlisted" }), "main");
	assert.equal(await likely({ repo: "o/phi", kind: "red", text: "x", owner: "s1" }, async () => { throw new Error("no board"); }, () => owners), "phi-dev");
});

test("a build alert is one line; a failed delivery throws so the scan does not mark it sent", async () => {
	const { makeNotify } = await import("../../plugins/health/builds.ts");
	const got = [];
	await makeNotify(async r => { got.push(r.text); }, nameOf)({ repo: "r", owner: "s1", kind: "red", text: "a\n  b" });
	assert.deepEqual(got, ["a b"]);
	await assert.rejects(makeNotify(async () => { throw new Error("no"); }, nameOf)({ repo: "r", kind: "red", text: "x" }));
});

test("the scan gets repos and previous state; its state is stored", async () => {
	const calls = [], sent = [];
	const scan = async o => { calls.push(o); await o.notify({ repo: "MisterBrookT/phi", number: 7, owner: "s1", kind: "red", text: "test failed: x", run: "r1" }); return { n: calls.length }; };
	const deliver = async r => { sent.push(r); };
	assert.equal(await buildsRun({ now: 1_000_000, scan, deliver, nameOf, repos: ["MisterBrookT/phi"] }), true);
	assert.deepEqual(calls[0].repos, ["MisterBrookT/phi"]);
	assert.deepEqual(kvGet(STATE, null), { n: 1 });
	assert.deepEqual(sent.map(s => [s.likely, s.key, s.run]), [["dev-loop", "build:MisterBrookT/phi#7:red", "r1"]]);
	assert.equal(await buildsRun({ now: 1_000_010, scan, deliver, nameOf, repos: [] }), false, "throttled");
	assert.equal(await buildsRun({ now: 1_000_020, scan, deliver, nameOf, repos: [] }), false);
	assert.equal(await buildsRun({ now: 1_200_000, scan, deliver, nameOf, repos: [] }), true);
	assert.deepEqual(calls[1].previous, { n: 1 });
});

// brook 2026-12-21 (issue #155): "Draft and closed PRs raise nothing; one alert per red state, to the owner, then the
// lead; a PR opened by a worker has an owner record." phi#183/#184 were opened with a plain `gh pr create` (a worker and
// its lead), never through agent-config/bin/pr, so no pr-owner row existed and the alert said "(no owner recorded)".
const { scanBuilds } = await import("../../plugins/health/build-scan.ts");
const red = (number, extra = {}) => ({ number, headRefOid: `sha${number}`, isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", statusCheckRollup: [{ name: "page 1/3", conclusion: "FAILURE", description: "FAIL x" }], ...extra });
const fakeGh = prs => async args => args[0] === "pr" && args.includes("--state") && args[args.indexOf("--state") + 1] === "open" ? prs.filter(p => p.state !== "CLOSED") : [];

test("#155: a draft PR and a closed PR raise nothing (already true on main: isDraft skipped, only open PRs listed)", async () => {
	const said = [];
	const gh = fakeGh([red(1, { isDraft: true }), red(2, { state: "CLOSED" })]);
	let prev = await scanBuilds({ repos: ["o/r"], previous: {}, notify: async a => { said.push(a); }, now: 0, gh, owner: () => "s1" });
	await scanBuilds({ repos: ["o/r"], previous: prev, notify: async a => { said.push(a); }, now: 60 * 60_000, gh, owner: () => "s1" });
	assert.deepEqual(said, []);
});

test("#155: one alert per red state, naming the owner", async () => {
	const sent = [], gh = fakeGh([red(3)]);
	const notify = makeNotifyFor(sent);
	let prev = {};
	for (const now of [0, 16 * 60_000, 30 * 60_000, 90 * 60_000]) prev = await scanBuilds({ repos: ["o/r"], previous: prev, notify, now, gh, owner: () => "s1" });
	assert.deepEqual(sent.map(s => s.likely), ["dev-loop"]);
});
const makeNotifyFor = sent => async a => (await import("../../plugins/health/builds.ts")).makeNotify(async r => { sent.push(r); }, nameOf)(a);

test("#155: a PR opened with a plain `gh pr create` records its opener; a worker's PR records its lead", async () => {
	const { recordPrOwner } = await import("../../plugins/health/builds.ts");
	const out = "remote: ...\nhttps://github.com/MisterBrookT/phi/pull/184\n";
	recordPrOwner({ toolName: "bash", input: { command: "git push && gh pr create --title x --body y" }, content: [{ type: "text", text: out }], isError: false }, "lead-1");
	assert.equal(kvGet("pr-owner:misterbrookt/phi#184", null), "lead-1");
	recordPrOwner({ toolName: "bash", input: { command: "gh pr create -R MisterBrookT/pi-x" }, content: [{ type: "text", text: "https://github.com/MisterBrookT/pi-x/pull/9" }], isError: false }, "worker-1", "lead-1");
	assert.equal(kvGet("pr-owner:misterbrookt/pi-x#9", null), "lead-1", "a worker ends soon; its lead owns the PR");
	kvSet("pr-owner:o/r#6", "worker-2"); // agent-config/bin/pr recorded the worker itself
	recordPrOwner({ toolName: "bash", input: { command: "~/workspace/agent-config/bin/pr --title t" }, content: [{ type: "text", text: "https://github.com/o/r/pull/6" }], isError: false }, "worker-2", "lead-2");
	assert.equal(kvGet("pr-owner:o/r#6", null), "lead-2", "the pr wrapper's worker id becomes its lead");
	recordPrOwner({ toolName: "bash", input: { command: "gh pr view 5" }, content: [{ type: "text", text: "https://github.com/o/r/pull/5" }], isError: false }, "x");
	recordPrOwner({ toolName: "bash", input: { command: "echo /pr && gh pr view 7" }, content: [{ type: "text", text: "https://github.com/o/r/pull/6" }], isError: false }, "x");
	assert.equal(kvGet("pr-owner:o/r#5", undefined), undefined, "only a command that opens a PR records it");
	assert.equal(kvGet("pr-owner:o/r#7", undefined), undefined, "arbitrary /pr text does not record it");
	recordPrOwner({ toolName: "bash", input: { command: "gh pr create" }, content: [{ type: "text", text: "https://github.com/MisterBrookT/phi/pull/184" }], isError: false }, "other");
	assert.equal(kvGet("pr-owner:misterbrookt/phi#184", null), "lead-1", "the first opener stays");
	// 2027-01-02: the forms sessions really use; `pr` no longer records by itself.
	const forms = ["pr", "pr --draft 'a title'", "~/.local/bin/pr", "git push -q\ngh pr create --fill", "url=$(gh pr create --fill); echo $url", "cd x && pr"];
	for (const [i, command] of forms.entries()) {
		recordPrOwner({ toolName: "bash", input: { command }, content: [{ type: "text", text: `https://github.com/o/forms/pull/${i + 1}` }], isError: false }, "s");
		assert.equal(kvGet(`pr-owner:o/forms#${i + 1}`, null), "s", command);
	}
	for (const command of ["gh pr view 9", "ls bin/pr-old", "cat agent-config/bin/pr", "echo pr"]) recordPrOwner({ toolName: "bash", input: { command }, content: [{ type: "text", text: "https://github.com/o/forms/pull/99" }], isError: false }, "s");
	assert.equal(kvGet("pr-owner:o/forms#99", undefined), undefined);
});

test("pr-owner.mjs records the opener for a `pr` that fails or runs as a job; the first stays; no session, no record", async () => {
	const { spawnSync } = await import("node:child_process"), script = new URL("../../scripts/pr-owner.mjs", import.meta.url).pathname;
	const go = (url, id) => { const env = { ...process.env }; delete env.PI_SESSION_ID; if (id) env.PI_SESSION_ID = id; return spawnSync(process.execPath, [script, url], { env, encoding: "utf8" }); };
	for (const id of ["s1", "s2"]) { const r = go("https://github.com/O/Job/pull/3", id); assert.equal(r.status, 0, r.stderr); }
	assert.equal(kvGet("pr-owner:o/job#3", null), "s1");
	assert.equal(go("https://github.com/o/job/pull/4").status, 0); assert.equal(kvGet("pr-owner:o/job#4", null), null);
	assert.equal(go("not a url", "s1").status, 2);
});
