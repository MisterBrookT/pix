// @area ui-phone @speed pr
// @passes-on-base 2026-12-30: the home has the learn skill, as phi 0.0.1 asks for it; an older phi does not look
// brook 11-15: "add learn session ... Use the book icon." brook 11-23 (sidebar v2): "4u and learn should not be special
// ad-hoc rows." "4u and learn are not special. Each is just a Pi session running a different agent." The phone has no learn
// entry; a running learn session is an ordinary row (flow-sidebar-v2.test.mjs). The hub keeps POST /api/learn: one idle start in ~.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRemoteHub } from "../../../plugins/remote/hub/remote-hub.ts";


test("one learn session: repeated taps while it starts launch once; it is started as learn", async t => {
	const home = mkdtempSync(join(tmpdir(), "learn-")); mkdirSync(join(home, ".pi/agent/skills/learn"), { recursive: true }); // phi 0.0.1: no skill = 404
	const launches = [], token = "m".repeat(32), hub = await startRemoteHub({ token, port: 0, home, launch: async (...a) => { launches.push(a); } });
	t.after(() => hub.close());
	const tap = () => fetch(`http://127.0.0.1:${hub.port}/api/learn`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" }).then(r => r.status);
	assert.deepEqual(await Promise.all([tap(), tap(), tap(), tap(), tap()]).then(s => s.sort()), [200, 200, 200, 200, 202]);
	assert.equal(launches.length, 1, "five fast taps (brook 11-15: five tabs) start one session");
	assert.equal(launches[0].find(a => a?.name)?.name, "learn", "not the folder name (me-2..5)");
});
