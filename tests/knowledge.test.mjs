import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync, closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../plugins/yoroshu/skills/yoroshu/scripts/knowledge.mjs", import.meta.url));
const verify = fileURLToPath(new URL("../plugins/yoroshu/skills/yoroshu/scripts/verify.mjs", import.meta.url));
const confirmed = {
  status: "Confirmed", topic: "test-command", note: "Run node --test.",
  basis: "The command passed.", applies: "Node 24.",
};
const tentative = {
  status: "Tentative", topic: "build-cache", note: "The build may require a fresh cache.",
  basis: "One cold build passed.", applies: "Local builds.",
};

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "yoroshu-knowledge-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "project");
  const agents = join(root, ".agents");
  const legacyFolder = join(agents, "yoroshu");
  const legacyFile = join(legacyFolder, "knowledge.md");
  const folder = join(root, ".yoroshu");
  const file = join(folder, "knowledge.md");
  mkdirSync(root);
  function run(args, value, project = root) {
    const input = join(dir, "input.json");
    const output = join(dir, "outcome.json");
    writeFileSync(input, JSON.stringify(value ?? null));
    const stdin = openSync(input, "r");
    const stdout = openSync(output, "w");
    let result;
    try {
      const [action, ...revisions] = args;
      result = spawnSync(process.execPath, [helper, action, project, ...revisions],
        { env: { ...process.env, HOME: dir }, stdio: [stdin, stdout, stdout] });
    } finally {
      closeSync(stdin);
      closeSync(stdout);
    }
    assert.ifError(result.error);
    return { code: result.status, outcome: JSON.parse(readFileSync(output, "utf8")) };
  }
  const status = () => run(["status"]);
  return {
    dir, root, agents, legacyFolder, legacyFile, folder, file, status, run,
    append: (value, revision = status().outcome.revision) => run(["append", revision], value),
    migrate: (topics, before = status().outcome) =>
      run(["migrate", before.revision, before.legacy.revision], topics),
  };
}

test("未作成の参照では書き込まず、初回保存で確度と根拠を記録する", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.status(), { code: 0, outcome: { revision: "missing", legacy: { revision: "missing" } } });
  assert.equal(existsSync(f.agents), false);
  assert.equal(existsSync(f.folder), false);
  assert.equal(f.append(confirmed).outcome.state, "saved");
  assert.equal(f.append(tentative).outcome.state, "saved");
  const text = readFileSync(f.file, "utf8");
  assert.match(text, /\*\*Confirmed\*\* \[test-command\] Run node --test\. \| The command passed\. \| Node 24\./);
  assert.match(text, /\*\*Tentative\*\* \[build-cache\]/);
  assert.equal(existsSync(f.agents), false);
});

test("旧ファイルを保持し、見出しだけ変更したコピーを読み取る", (t) => {
  const f = fixture(t);
  const legacy = join(f.agents, "makaseta", "knowledge.md");
  const entries = "\r\n\r\n- **Confirmed** [test-command] Use node --test. | Verified by maintainer. | Node 24.\r\n";
  const original = "# Makaseta knowledge" + entries;
  mkdirSync(join(f.agents, "makaseta"), { recursive: true });
  writeFileSync(legacy, original);
  assert.equal(f.status().outcome.revision, "missing");
  assert.equal(existsSync(f.file), false);

  mkdirSync(f.folder);
  const migrated = "# Yoroshu knowledge" + entries;
  writeFileSync(f.file, migrated, { flag: "wx" });
  assert.equal(f.status().code, 0);
  assert.equal(f.append(confirmed).outcome.state, "duplicate");
  assert.equal(readFileSync(f.file, "utf8"), migrated);
  assert.equal(readFileSync(legacy, "utf8"), original);
});

test("読み取り専用の旧知見を移行し、元のバイト列を保持して重複を防ぐ", (t) => {
  const f = fixture(t);
  mkdirSync(f.legacyFolder, { recursive: true });
  const original = "# Yoroshu knowledge\r\n\r\n" +
    "- **Tentative** [build-cache] The build may require a fresh cache. | One cold build passed. | Local builds.\r\n";
  writeFileSync(f.legacyFile, original, { mode: 0o400 });
  chmodSync(f.legacyFolder, 0o500);
  try {
    const { revision, legacy } = f.status().outcome;
    assert.equal(revision, "missing");
    assert.match(legacy.revision, /^[a-f0-9]{64}$/);
    assert.equal(existsSync(f.folder), false);
    assert.deepEqual(f.migrate(["build-cache"]).outcome,
      { state: "migrated", imported: 1, duplicates: 0, conflicts: 0, rejected: 0 });
    const migrated = readFileSync(f.file, "utf8");
    assert.equal(migrated, original.replaceAll("\r\n", "\n"));
    assert.equal(f.append(confirmed).outcome.state, "saved");
    assert.deepEqual(f.migrate(["build-cache"]).outcome,
      { state: "unchanged", imported: 0, duplicates: 1, conflicts: 0, rejected: 0 });
    assert.equal(readFileSync(f.file, "utf8").split("[build-cache]").length, 2);
    assert.equal(readFileSync(f.legacyFile, "utf8"), original);
  } finally {
    chmodSync(f.legacyFolder, 0o700);
  }
});

test("新旧の競合、未確認の項目、機密情報を除き、既存の知見を保持する", (t) => {
  const f = fixture(t);
  assert.equal(f.append(confirmed).outcome.state, "saved");
  const current = readFileSync(f.file, "utf8");
  mkdirSync(f.legacyFolder, { recursive: true });
  writeFileSync(f.legacyFile, "# Yoroshu knowledge\n\n" +
    "- **Tentative** [test-command] Use a different test command. | Old notes. | Local tests.\n" +
    "- **Confirmed** [duplicate] Run NODE --test. | Old notes. | Local tests.\n" +
    "- **Confirmed** [contact] Old contact information. | name@example.test | Local tests.\n" +
    "- **Tentative** [unreviewed] Unreviewed entry. | Old notes. | Local tests.\n" +
    "- **Tentative** [build-cache] The build may require a fresh cache. | One cold build passed. | Local builds.\n");
  const result = f.migrate(["test-command", "duplicate", "contact", "build-cache"]);
  assert.deepEqual(result.outcome, { state: "migrated", imported: 1, duplicates: 1, conflicts: 1, rejected: 1 });
  assert.doesNotMatch(JSON.stringify(result), /name@example\.test/);
  assert.equal(readFileSync(f.file, "utf8"), current +
    "- **Tentative** [build-cache] The build may require a fresh cache. | One cold build passed. | Local builds.\n");
});

test("確認後の旧ファイルの変更を拒み、壊れた旧ファイルがあっても新規保存できる", (t) => {
  const f = fixture(t);
  mkdirSync(f.legacyFolder, { recursive: true });
  const old = "# Yoroshu knowledge\n\n- **Confirmed** [test-command] Run node --test. | Verified. | Node 24.\n";
  writeFileSync(f.legacyFile, old);
  const before = f.status().outcome;
  writeFileSync(f.legacyFile, old.replace("Verified.", "Edited."));
  assert.deepEqual(f.migrate(["test-command"], before).outcome, {
    state: "skipped", path: ".agents/yoroshu/knowledge.md", reason: "legacy knowledge changed since review",
  });
  assert.equal(existsSync(f.folder), false);
  writeFileSync(f.legacyFile, "invalid\n");
  assert.deepEqual(f.status().outcome.legacy, {
    state: "skipped", path: ".agents/yoroshu/knowledge.md", reason: "invalid knowledge format",
  });
  assert.equal(f.append(confirmed).outcome.state, "saved");
  assert.equal(readFileSync(f.legacyFile, "utf8"), "invalid\n");
});

test("移行は旧保存先のリンクをたどらず、並行して更新された新ファイルを保持する", (t) => {
  const f = fixture(t);
  const old = "# Yoroshu knowledge\n\n- **Confirmed** [test-command] Run node --test. | Verified. | Node 24.\n";
  const outside = join(f.dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "knowledge.md"), old);
  mkdirSync(f.agents);
  symlinkSync(outside, f.legacyFolder, "dir");
  assert.deepEqual(f.status().outcome.legacy, {
    state: "skipped", path: ".agents/yoroshu/knowledge.md", reason: "unsafe knowledge directory",
  });
  rmSync(f.legacyFolder);
  mkdirSync(f.legacyFolder);
  writeFileSync(f.legacyFile, old);
  const before = f.status().outcome;
  assert.equal(f.append(tentative).outcome.state, "saved");
  const current = readFileSync(f.file, "utf8");
  assert.deepEqual(f.migrate(["test-command"], before).outcome, {
    state: "skipped", path: ".yoroshu/knowledge.md", reason: "knowledge changed since review",
  });
  assert.equal(readFileSync(f.file, "utf8"), current);
  assert.equal(readFileSync(f.legacyFile, "utf8"), old);
  assert.equal(readFileSync(join(outside, "knowledge.md"), "utf8"), old);
});

test("新保存先が読み取り専用なら保存を保留し、相対パスと理由を返す", {
  skip: process.platform === "win32" || process.getuid?.() === 0,
}, (t) => {
  const f = fixture(t);
  assert.equal(f.append(confirmed).outcome.state, "saved");
  const original = readFileSync(f.file, "utf8");
  chmodSync(f.folder, 0o500);
  try {
    assert.deepEqual(f.append(tentative), {
      code: 1, outcome: { state: "skipped", path: ".yoroshu/knowledge.md", reason: "EACCES" },
    });
    assert.equal(readFileSync(f.file, "utf8"), original);
  } finally {
    chmodSync(f.folder, 0o700);
  }
});

test("重複を防ぎ、人間が訂正した記録を改変しない", (t) => {
  const f = fixture(t);
  mkdirSync(f.folder, { recursive: true });
  const human = "# Yoroshu knowledge\r\n\r\n- **Confirmed** [test-command] Use node --test. | Verified by maintainer. | Node 24.\r\n";
  writeFileSync(f.file, human);
  assert.equal(f.append(confirmed).outcome.state, "duplicate");
  assert.equal(f.append({ ...confirmed, topic: "other", note: "Use NODE --test." }).outcome.state, "duplicate");
  assert.equal(readFileSync(f.file, "utf8"), human);
  assert.equal(f.append(tentative).outcome.state, "saved");
  assert.ok(readFileSync(f.file, "utf8").startsWith(human));
});

test("認証情報と個人情報の代表例を保存せず、出力に値を含めない", (t) => {
  const f = fixture(t);
  for (const basis of ["Authorization: Bearer synthetic-test-token", "name@example.test"]) {
    const result = f.append({ ...confirmed, basis });
    assert.equal(result.code, 1);
    assert.equal(result.outcome.reason, "candidate contains sensitive information");
    assert.equal(JSON.stringify(result).includes(basis), false);
  }
  assert.equal(existsSync(f.folder), false);
});

test("ディレクトリのシンボリックリンクとファイルのハードリンクを拒否する", (t) => {
  const f = fixture(t);
  const outside = join(f.dir, "outside");
  mkdirSync(outside);
  symlinkSync(outside, f.folder, "dir");
  assert.equal(f.status().code, 1);
  assert.equal(f.append(confirmed, "missing").code, 1);
  assert.equal(existsSync(join(outside, "knowledge.md")), false);
  rmSync(f.folder);
  mkdirSync(f.folder, { recursive: true });
  const source = join(outside, "knowledge.md");
  const contents = "# Yoroshu knowledge\n";
  writeFileSync(source, contents);
  symlinkSync(source, f.file);
  assert.equal(f.status().code, 1);
  rmSync(f.file);
  linkSync(source, f.file);
  assert.equal(f.status().code, 1);
  assert.equal(f.append(confirmed, "missing").code, 1);
  assert.equal(readFileSync(source, "utf8"), contents);
});

test("並行更新、ロック競合、壊れた形式では既存内容を保持する", (t) => {
  const f = fixture(t);
  const before = f.status().outcome.revision;
  assert.equal(f.append(confirmed, before).outcome.state, "saved");
  const original = readFileSync(f.file, "utf8");
  assert.equal(f.append(tentative, before).outcome.reason, "knowledge changed since review");
  const lock = join(f.folder, ".knowledge.lock");
  mkdirSync(lock);
  assert.equal(f.append(tentative).outcome.reason, "EEXIST");
  assert.equal(readFileSync(f.file, "utf8"), original);
  rmSync(lock, { recursive: true });
  const broken = original + "```\n";
  writeFileSync(f.file, broken);
  assert.equal(f.status().code, 1);
  assert.equal(f.append(tentative, before).code, 1);
  assert.equal(readFileSync(f.file, "utf8"), broken);
});

test("知見の作成と追記のどちらも検証結果を古くする", (t) => {
  const f = fixture(t);
  assert.equal(spawnSync("git", ["init", "-q", f.root], { stdio: "ignore" }).status, 0);
  assert.equal(spawnSync("git", ["-C", f.root, "config", "yoroshu.publishTo", "https://example.org/team/project"]).status, 0);
  const plan = join(f.dir, "plan.json");
  writeFileSync(plan, JSON.stringify({ repo: f.root,
    checks: [{ id: "test", cwd: ".", argv: [process.execPath, "-e", ""] }] }));
  const check = (...args) => spawnSync(process.execPath, [verify, ...args], { stdio: "ignore" }).status;
  assert.equal(check("run", plan, "test"), 0);
  assert.equal(f.append(confirmed).outcome.state, "saved");
  assert.equal(check("check", plan), 2);
  assert.equal(check("run", plan, "test"), 0);
  assert.equal(f.append(tentative).outcome.state, "saved");
  assert.equal(check("check", plan), 2);
  assert.equal(check("run", plan, "test"), 0);
  assert.equal(check("check", plan), 0);
});

test("local worktrees share locks and reviewed migration, clones and Git mode stay separate", t => {
  const f = fixture(t);
  const git = (...args) => {
    const result = spawnSync("git", ["-C", f.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args]);
    assert.equal(result.status, 0, String(result.stderr));
  };
  const run = (root, action = "status", args = [], value = null) => {
    return f.run([action, ...args], value, root).outcome;
  };
  git("init", "-q");
  git("commit", "--allow-empty", "-qm", "base");
  const other = join(f.dir, "other");
  git("worktree", "add", "-q", other);
  const clone = join(f.dir, "clone");
  git("clone", "-q", f.root, clone);
  const url = "https://example.org/team/project";
  git("config", "yoroshu.publishTo", url);
  assert.equal(run(f.root).publishTo, url);
  git("config", "--add", "yoroshu.publishTo", "https://example.org/another");
  assert.equal(run(f.root).reason, "invalid publication setting");
  git("config", "--replace-all", "yoroshu.publishTo", url);
  assert.equal(run(f.root, "append", ["missing"], confirmed).state, "saved");
  git("add", ".yoroshu/knowledge.md");
  git("config", "--unset", "yoroshu.publishTo");
  const before = run(f.root);
  assert.equal(before.mode, "local");
  assert.equal(before.path, run(other).path);
  assert.notEqual(before.path, run(clone).path);
  assert.equal(run(f.root, "migrate-previous", ["missing", before.previous.revision], [confirmed.topic]).imported, 1);
  assert.equal(run(other, "append", ["missing"], tentative).state, "skipped");
  const revision = run(other).revision;
  mkdirSync(join(before.path, "..", ".knowledge.lock"));
  assert.equal(run(other, "append", [revision], tentative).reason, "EEXIST");
  rmSync(join(before.path, "..", ".knowledge.lock"), { recursive: true });
  assert.equal(run(other, "append", [revision], tentative).state, "saved");
  git("worktree", "remove", other);
  assert.match(readFileSync(before.path, "utf8"), /test-command.*\n.*build-cache/);
  assert.doesNotMatch(readFileSync(f.file, "utf8"), /build-cache/);
});

test("standard checkout upgrades without setup and protects private entries from git add", t => {
  const f = fixture(t);
  assert.equal(f.append(confirmed).outcome.state, "saved");
  const git = (...args) => spawnSync("git", ["-C", f.root, ...args], { stdio: "ignore" }).status;
  assert.equal(git("init", "-q"), 0);
  const { path, previous } = f.status().outcome;
  assert.equal(path, join(f.folder, "local", "knowledge.md"));
  assert.equal(f.run(["migrate-previous", "missing", previous.revision], [confirmed.topic]).outcome.imported, 1);
  assert.equal(f.append(tentative).outcome.state, "saved");
  assert.match(readFileSync(path, "utf8"), /test-command.*\n.*build-cache/);
  assert.doesNotMatch(readFileSync(f.file, "utf8"), /build-cache/);
  assert.equal(git("add", "-A"), 0);
  assert.equal(git("ls-files", "--error-unmatch", ".yoroshu/local"), 1);
  assert.equal(git("add", "-f", ".yoroshu/local/knowledge.md"), 0);
  assert.match(f.append(confirmed).outcome.reason, /untracked and ignored/);
});

test("local store does not replace existing ignore rules", t => {
  const f = fixture(t);
  assert.equal(spawnSync("git", ["init", "-q", f.root], { stdio: "ignore" }).status, 0);
  const dir = join(f.folder, "local");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "!knowledge.md\n");
  assert.match(f.append(confirmed).outcome.reason, /untracked and ignored/);
  assert.equal(readFileSync(join(dir, ".gitignore"), "utf8"), "!knowledge.md\n");
  assert.equal(existsSync(join(dir, "knowledge.md")), false);
});
