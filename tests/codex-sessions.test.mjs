import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { withServer, withStudyThread } from "../experiments/codex-native/session.mjs";

function fixture() {
  const calls = [];
  const foreignId = "another-trial";
  return {
    calls, foreignId,
    rpc: async (method, params) => {
      calls.push([method, params]);
      return { thread: { id: method === "thread/start" ? "owned" : foreignId } };
    },
    archive: async threadId => calls.push(["thread/archive", { threadId }]),
    report: row => calls.push(["report", row]),
  };
}

test("ephemeral threads are explicitly requested and need no archive", async () => {
  const { calls, rpc, archive, report } = fixture();
  await withStudyThread({ ephemeral: true, archive, report }, start =>
    start(rpc, { cwd: "/fixture", ephemeral: false }));
  assert.deepEqual(calls, [["thread/start", { cwd: "/fixture", ephemeral: true }]]);
});

test("a server that ignores ephemeral fails and cleans up the owned ID", async () => {
  const { calls, archive, report } = fixture();
  await assert.rejects(withStudyThread({ ephemeral: true, archive, report }, start =>
    start(async () => ({ thread: { id: "owned", ephemeral: false } }), {})), /did not honor ephemeral/);
  assert.deepEqual(calls, [
    ["thread/archive", { threadId: "owned" }],
    ["report", { threadId: "owned", archive: "archived" }],
  ]);
});

test("archives only the ID from start after resume and evidence collection", async () => {
  const { calls, foreignId, rpc, archive, report } = fixture();
  await withStudyThread({ ephemeral: false, archive, report }, async start => {
    await start(rpc, {});
    await rpc("thread/resume", { threadId: foreignId });
    report({ evidenceSaved: true });
  });
  assert.deepEqual(calls, [
    ["thread/start", { ephemeral: false }],
    ["thread/resume", { threadId: foreignId }],
    ["report", { evidenceSaved: true }],
    ["thread/archive", { threadId: "owned" }],
    ["report", { threadId: "owned", archive: "archived" }],
  ]);
});

test("archives the started ID after a failed study", async () => {
  const { calls, rpc, archive, report } = fixture();
  const failure = new Error("evidence assertion failed");
  await assert.rejects(withStudyThread({ ephemeral: false, archive, report }, async start => {
    await start(rpc, {});
    throw failure;
  }), failure);
  assert.deepEqual(calls.at(-1), ["report", { threadId: "owned", archive: "archived" }]);
});

test("interruptions still trigger archive when start returns an ID", async () => {
  const { calls, rpc, archive, report } = fixture();
  const controller = new AbortController();
  const signal = controller.signal;
  await assert.rejects(withStudyThread({ ephemeral: false, archive, report }, async start => {
    await start(async (...args) => {
      controller.abort(new Error("Study interrupted by SIGTERM"));
      return rpc(...args);
    }, {});
    signal.throwIfAborted();
  }), /Study interrupted by SIGTERM/);
  assert.deepEqual(calls.at(-1), ["report", { threadId: "owned", archive: "archived" }]);
});

test("reports archive errors and fails even if the study succeeded", async () => {
  const { calls, rpc, report } = fixture();
  const archive = async () => { throw new Error("RPC -32601: method not found"); };
  await assert.rejects(withStudyThread({ ephemeral: false, archive, report }, start => start(rpc, {})),
    /thread\/archive failed for owned: RPC -32601/);
  assert.deepEqual(calls.at(-1), [
    "report", { threadId: "owned", archive: "failed", reason: "RPC -32601: method not found" },
  ]);
});

test("failed start records unknown cleanup without targeting another ID", async () => {
  const { calls, archive, report } = fixture();
  const rpc = async () => { throw new Error("connection lost"); };
  await assert.rejects(withStudyThread({ ephemeral: false, archive, report }, start => start(rpc, {})),
    /connection lost/);
  assert.deepEqual(calls, [
    ["report", { archive: "unverified", reason: "thread/start: connection lost" }],
  ]);
});

test("real CLI keeps the evidence and removes only the owned ID from active history", {
  skip: process.env.YOROSHU_TEST_REAL_CLI !== "1",
}, async t => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "yoroshu-sessions-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_|CODEX_|CHATGPT_|AZURE_OPENAI_)/i.test(key)) delete env[key];
  }
  env.CODEX_HOME = cwd;
  const server = {
    executable: process.env.YOROSHU_CLI || "codex",
    args: ["--no-daemon", "app-server", "--stdio", "--enable", "goals"],
    cwd, env,
    clientInfo: { name: "yoroshu_session_test", version: "1" },
  };
  const connect = work => withServer(server, ({ rpc }) => work(rpc));
  const params = { cwd, approvalPolicy: "never", sandbox: "read-only" };
  const list = async (rpc, ids, archived) =>
    (await rpc("thread/list", { includedThreadIds: ids, archived })).data;
  const saveGoal = (rpc, threadId, objective) =>
    rpc("thread/goal/set", { threadId, objective, status: "paused", tokenBudget: 500, origin: "user" });
  const reports = [];
  const archive = threadId => connect(rpc => rpc("thread/archive", { threadId }));
  const report = row => reports.push(row);

  const temporary = await withStudyThread({ ephemeral: true, archive, report }, start =>
    connect(async rpc => {
      const { thread } = await start(rpc, params);
      await assert.rejects(rpc("thread/goal/get", { threadId: thread.id }), /ephemeral thread does not support goals/);
      return thread;
    }));
  assert.equal(temporary.ephemeral, true);
  assert.equal(temporary.path, null);

  // This sentinel is created by the test harness, outside the cleanup scope.
  // The entire profile is temporary. Production never discovers targets by list.
  const foreign = await connect(async rpc => {
    const { thread } = await rpc("thread/start", { ...params, ephemeral: false });
    await saveGoal(rpc, thread.id, "Foreign thread");
    return thread;
  });
  let originalBytes;
  const owned = await withStudyThread({ ephemeral: false, archive, report }, async start => {
    const thread = await connect(async rpc => {
      const { thread } = await start(rpc, params);
      await saveGoal(rpc, thread.id, "Owned thread");
      return thread;
    });
    await connect(async rpc => {
      assert.deepEqual((await list(rpc, [thread.id, temporary.id], false)).map(item => item.id), [thread.id]);
      await rpc("thread/resume", { ...params, threadId: thread.id });
      const { goal } = await rpc("thread/goal/get", { threadId: thread.id });
      assert.equal(goal.objective, "Owned thread");
      assert.equal(goal.status, "paused");
    });
    originalBytes = readFileSync(thread.path);
    return thread;
  });
  assert.deepEqual(reports, [{ threadId: owned.id, archive: "archived" }]);
  assert.equal(existsSync(owned.path), false);
  await connect(async rpc => {
    const ids = [owned.id, foreign.id, temporary.id];
    assert.deepEqual((await list(rpc, ids, false)).map(item => item.id), [foreign.id]);
    const archived = await list(rpc, ids, true);
    assert.deepEqual(archived.map(item => item.id), [owned.id]);
    assert.deepEqual(readFileSync(archived[0].path), originalBytes);
  });
});
