import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { withServer } from "../experiments/codex-native/session.mjs";

test("isolated Codex profile installs and detects both explicit Yoroshu skills", {
  skip: process.env.YOROSHU_TEST_REAL_CLI !== "1",
}, async (t) => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), "yoroshu-install-")));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const repo = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
  const executable = process.env.YOROSHU_CLI || "codex";
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_|CODEX_|CHATGPT_|AZURE_OPENAI_)/i.test(key)) delete env[key];
  }
  env.CODEX_HOME = join(fixture, "codex");
  mkdirSync(env.CODEX_HOME);
  const cli = (...args) => execFileSync(executable, args, { cwd: fixture, env, encoding: "utf8" });
  const selector = "yoroshu@yoroshu-local";
  const marketplace = "yoroshu-local";
  const list = () => withServer({
    executable, args: ["--no-daemon", "app-server", "--stdio"], cwd: fixture, env,
    clientInfo: { name: "yoroshu_install_test", version: "1" },
  }, async ({ rpc }) => {
    const { data } = await rpc("skills/list", { cwds: [fixture] });
    assert.deepEqual(data.flatMap(({ errors }) => errors), []);
    return data.flatMap(({ skills }) => skills);
  });

  cli("plugin", "marketplace", "add", repo);
  const added = JSON.parse(cli("plugin", "add", selector, "--json"));
  const { installedPath } = added;
  const source = join(repo, "plugins", "yoroshu");
  execFileSync("diff", ["-r", source, installedPath]);
  const { installed } = JSON.parse(cli("plugin", "list", "--marketplace", marketplace, "--json"));
  const version = JSON.parse(readFileSync(join(source, ".codex-plugin", "plugin.json"), "utf8")).version;
  assert.equal(added.pluginId, selector);
  assert.equal(added.version, version);
  assert.ok(installed.some((plugin) => plugin.pluginId === selector && plugin.enabled && plugin.version === version));

  const skills = await list();
  for (const name of ["yoroshu", "reflect"]) {
    const skill = skills.find((entry) => entry.name === "yoroshu:" + name);
    assert.ok(skill?.enabled, "installed skill: " + name);
    assert.equal(skill.pluginId, selector);
    assert.equal(skill.path, join(installedPath, "skills", name, "SKILL.md"));
  }
  assert.equal(skills.some(({ name }) => name.startsWith("makaseta:")), false);

  cli("plugin", "remove", selector);
  cli("plugin", "marketplace", "remove", marketplace);
  assert.equal((await list()).some(({ name }) => name.startsWith("yoroshu:")), false);
});
