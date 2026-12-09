import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../plugins/yoroshu/skills/yoroshu/scripts/verify.mjs", import.meta.url));
const node = (program) => [process.execPath, "-e", program];

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "yoroshu-test-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  const filename = join(dir, "plan.json");
  const plan = { repo, checks: [{ id: "main", cwd: ".", argv: node("") }] };
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "inherit" });
  const write = (name, text) => writeFileSync(join(repo, name), text);
  function call(action, id) {
    writeFileSync(filename, JSON.stringify(plan));
    const stdout = join(dir, "stdout");
    const stderr = join(dir, "stderr");
    const out = openSync(stdout, "w");
    const err = openSync(stderr, "w");
    let result;
    try {
      result = spawnSync(process.execPath, [helper, action, filename, ...(id ? [id] : [])], {
        stdio: ["ignore", out, err],
        env: { ...process.env, YOROSHU_TEST_SECRET: "value-must-not-appear-in-evidence" },
      });
    } finally {
      closeSync(out);
      closeSync(err);
    }
    assert.ifError(result.error);
    return {
      code: result.status,
      outcomes: readFileSync(stdout, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse),
      stderr: readFileSync(stderr, "utf8"),
    };
  }

  mkdirSync(repo);
  git("init", "--quiet");
  write(".gitignore", "ignored*\n");
  write("tracked.txt", "before");
  git("add", ".");
  return {
    repo, plan, write, git,
    run: (id = "main") => call("run", id),
    check: () => call("check"),
    record: () => JSON.parse(readFileSync(filename + ".main.result.json", "utf8")),
  };
}

function expect({ code, outcomes, stderr }, expected, ...states) {
  assert.equal(code, expected, stderr);
  assert.deepEqual(outcomes.map(({ state }) => state), states);
}

test("同名の追跡ファイルを変更すると未検証になり、再実行すると合格に戻る", (t) => {
  const f = fixture(t);
  expect(f.run(), 0, "passed");
  expect(f.check(), 0, "passed");
  f.write("tracked.txt", "update");
  expect(f.check(), 2, "unverified");
  f.git("add", "tracked.txt");
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
  expect(f.check(), 0, "passed");
  rmSync(join(f.repo, "tracked.txt"));
  expect(f.check(), 2, "unverified");
});

test("未追跡ファイルの追加・変更・削除を検出する", (t) => {
  const f = fixture(t);
  const filename = "new\tfile\n.txt";
  expect(f.run(), 0, "passed");
  f.write(filename, "first");
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
  f.write(filename, "later");
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
  rmSync(join(f.repo, filename));
  expect(f.check(), 2, "unverified");
});

test("実行中の変更は終了0でも未検証とする", (t) => {
  const f = fixture(t);
  f.plan.checks[0].argv = node('require("node:fs").writeFileSync("tracked.txt", "changed")');
  expect(f.run(), 2, "unverified");
  const record = f.record();
  assert.equal(record.result.exitCode, 0);
  assert.notEqual(record.before, record.after);
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
});

test("失敗、未実行、実行不能、中断を区別し、変更後の失敗は未検証とする", (t) => {
  const f = fixture(t);
  expect(f.check(), 2, "unverified");
  f.plan.checks[0].argv = node("process.exit(7)");
  expect(f.run(), 1, "failed");
  assert.equal(f.record().result.exitCode, 7);
  expect(f.check(), 1, "failed");
  f.write("tracked.txt", "later");
  expect(f.check(), 2, "unverified");

  f.plan.checks[0].argv = [join(f.repo, "nonexistent-command")];
  expect(f.run(), 2, "unverified");
  assert.equal(f.record().result.error, "ENOENT");
  expect(f.check(), 2, "unverified");

  f.plan.checks[0].argv = node('process.kill(process.pid, "SIGTERM")');
  expect(f.run(), 2, "unverified");
  assert.equal(f.record().result.signal, "SIGTERM");
  expect(f.check(), 2, "unverified");
});

test("全チェックが現状態で揃うまで合格にせず、空の一覧を拒否する", (t) => {
  const f = fixture(t);
  f.plan.checks.push({ id: "second", cwd: ".", argv: node("") });
  expect(f.run(), 0, "passed");
  expect(f.check(), 2, "passed", "unverified");
  expect(f.run("second"), 0, "passed");
  expect(f.check(), 0, "passed", "passed");
  f.plan.checks = [];
  expect(f.check(), 2);
});

test("コマンドと作業ディレクトリを照合し、引数と環境変数の値を結果へ保存しない", (t) => {
  const f = fixture(t);
  mkdirSync(join(f.repo, "sub"));
  f.plan.checks[0].argv = node('if (!process.env.YOROSHU_TEST_SECRET) process.exit(1)');
  expect(f.run(), 0, "passed");
  const record = f.record();
  assert.equal(record.command.id, "main");
  assert.equal(record.command.cwd, f.repo);
  assert.match(record.command.argvSha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(record), /YOROSHU_TEST_SECRET|value-must-not-appear/);
  f.plan.checks[0].cwd = "sub";
  expect(f.check(), 2, "unverified");
  f.plan.checks[0].cwd = ".";
  f.plan.checks[0].argv = node("");
  expect(f.check(), 2, "unverified");
});

test("ignore対象は指定したファイルだけを含め、実行権とシンボリックリンクも照合する", (t) => {
  const f = fixture(t);
  f.plan.include = ["ignored-artifact"];
  f.write("ignored-artifact", "first");
  symlinkSync("tracked.txt", join(f.repo, "link"));
  expect(f.run(), 0, "passed");
  f.write("ignored-output", "log");
  expect(f.check(), 0, "passed");
  f.write("ignored-artifact", "later");
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
  chmodSync(join(f.repo, "tracked.txt"), 0o755);
  expect(f.check(), 2, "unverified");
  expect(f.run(), 0, "passed");
  rmSync(join(f.repo, "link"));
  symlinkSync("ignored-artifact", join(f.repo, "link"));
  expect(f.check(), 2, "unverified");
});
