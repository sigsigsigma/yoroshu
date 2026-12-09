import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../scripts/check-version.mjs", import.meta.url));

function fixture(t, { name = "yoroshu", initialVersion = "0.0.1" } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "yoroshu-version-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const write = (path, contents) => {
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
  };
  const version = (value, plugin = "yoroshu") =>
    write(`plugins/${plugin}/.codex-plugin/plugin.json`, JSON.stringify({ name: plugin, version: value }));
  const rename = (from, to) => renameSync(join(cwd, "plugins", from), join(cwd, "plugins", to));
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=Yoroshu Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Fixture");
  };
  const check = (exitCode, output, ...args) => {
    const result = spawnSync(process.execPath, [checker, ...args], { cwd, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, exitCode, result.stdout + result.stderr);
    assert.match(exitCode === 0 ? result.stdout : result.stderr, output);
  };
  git("init", "-q");
  version(initialVersion, name);
  commit();
  return { git, write, rename, version, commit, check, base: git("rev-parse", "HEAD").trim() };
}

test("配布ファイルと marketplace 定義の変更にはバージョン更新が必要", (t) => {
  const { write, version, commit, check, git, base } = fixture(t);
  write("plugins/yoroshu/skills/yoroshu/SKILL.md", "Updated skill\n");
  commit();
  check(1, /without updating version 0\.0\.1/, "changes", base, "HEAD");
  version("0.0.2");
  commit();
  check(0, /0\.0\.2/, "changes", base, "HEAD");
  const updated = git("rev-parse", "HEAD").trim();
  write(".agents/plugins/marketplace.json", "{}\n");
  commit();
  check(1, /without updating version 0\.0\.2/, "changes", updated, "HEAD");
});

test("文書だけの変更ではバージョンを維持できる", (t) => {
  const { write, commit, check, base } = fixture(t);
  write("docs/research.md", "Notes\n");
  commit();
  check(0, /0\.0\.1/, "changes", base, "HEAD");
});

test("タグが指すコミットの manifest と比較する", (t) => {
  const { git, version, commit, check } = fixture(t);
  git("-c", "user.name=Yoroshu Test", "-c", "user.email=test@example.invalid", "tag", "-am", "Fixture", "v0.0.1");
  git("tag", "v0.0.2");
  version("0.0.2");
  commit();
  check(0, /Tag v0\.0\.1 matches/, "tag", "v0.0.1");
  check(1, /Tag v0\.0\.2 does not match manifest version v0\.0\.1/, "tag", "v0.0.2");
  git("branch", "v0.0.3");
  check(1, /Needed a single revision/, "tag", "v0.0.3");
});

test("manifest のバージョンを SemVer として検査する", (t) => {
  const { version, commit, check, base } = fixture(t);
  version("0.0.2-rc.01");
  commit();
  check(1, /valid SemVer/, "changes", base, "HEAD");
  version("0.0.2-rc.1+build.01");
  commit();
  check(0, /0\.0\.2-rc\.1\+build\.01/, "changes", base, "HEAD");
});

test("旧配布からの改名では同じ版を使え、改名後の配布変更には版の更新が必要", (t) => {
  const { write, rename, version, commit, check, git, base } = fixture(t, {
    name: "makaseta", initialVersion: "0.1.0",
  });
  git("tag", "v0.1.0");
  rename("makaseta", "yoroshu");
  commit();
  check(1, /must declare the plugin name yoroshu/, "changes", base, "HEAD");
  version("0.1.0");
  commit();
  check(0, /yoroshu version check passed/, "changes", base, "HEAD");
  check(0, /makaseta manifest/, "tag", "v0.1.0");
  const renamed = git("rev-parse", "HEAD").trim();
  write(".agents/plugins/marketplace.json", "{}\n");
  commit();
  check(1, /without updating version 0\.1\.0/, "changes", renamed, "HEAD");
  rename("yoroshu", "makaseta");
  version("0.1.1", "makaseta");
  commit();
  check(1, /cannot switch back/, "changes", renamed, "HEAD");
});

test("両方の配布 manifest があれば拒否する", (t) => {
  const { version, commit, check, base } = fixture(t);
  version("0.0.1", "makaseta");
  commit();
  check(1, /expected exactly one distribution manifest/, "changes", base, "HEAD");
});
