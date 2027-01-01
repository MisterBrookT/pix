// @area ui-phone @speed pr
// @passes-on-base 2027-01-02: moved from tests/remote/flow-remote.test.mjs as it was
// The real chain: a Pi session with pix's plan tool and phi's remote, read back from phi's hub.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import registerRemote from "../../plugins/remote/index.ts";
import { call, piSession, say } from "../helpers/pi-session.mjs";
import { sessionHub } from "../helpers/session-hub.mjs";
import { flat } from "../helpers/session-read.mjs";

test("the phone sees the current todo plan from a real Pi session", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "phi-remote-todo-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const tokenPath = join(dir, "token");
  const probe = await sessionHub(t, tokenPath), port = probe.port;
  const { default: registerTodo } = await import("../../plugins/todo/index.ts");
  const replies = [
    // brook 11-10: update_plan replaced the todo tool (one call sends the whole plan); the todo alias is gone.
    () => call("update_plan", { plan: [{ step: "Read", status: "pending" }, { step: "Fix", status: "pending" }] }),
    () => say("planned"),
    () => call("update_plan", { plan: [{ step: "Read", status: "completed" }, { step: "Fix", status: "pending" }] }, "t2"),
    () => say("one done"),
  ];
  const h = await piSession(t, () => replies.shift()(), { tools: ["update_plan"], extensions: [registerTodo, pi => registerRemote(pi, { port, tokenPath, transports: [] })] });
  await h.session.prompt("/rc");
  const headers = { authorization: `Bearer ${(await readFile(tokenPath, "utf8")).trim()}` };
  const get = async () => (await fetch(`http://127.0.0.1:${port}/api/sessions/${h.session.sessionManager.getSessionId()}?after=0&all=1`, { headers })).json().then(flat);
  await h.session.prompt("plan");
  await h.session.prompt("continue");
  let todos;
  for (let i = 0; i < 60; i++) { todos = (await get()).todos; if (todos?.[0]?.status === "done") break; await new Promise(r => setTimeout(r, 50)); }
  assert.deepEqual(todos?.map(x => [x.text, x.status]), [["Read", "done"], ["Fix", "pending"]]);
});
