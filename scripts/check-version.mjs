import { execFileSync } from "node:child_process";

const current = "yoroshu";
const legacy = "makaseta";
const manifestPath = (name) => `plugins/${name}/.codex-plugin/plugin.json`;
const distributionPaths = [`plugins/${current}`, `plugins/${legacy}`, ".agents/plugins/marketplace.json"];
const semver = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const commit = (ref) => git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();

function distributionAt(revision) {
  const manifests = git("ls-tree", "-r", "--name-only", revision, "--", manifestPath(current), manifestPath(legacy))
    .trim().split("\n");
  if (manifests.length !== 1 || !manifests[0]) {
    throw Error(`${revision}: expected exactly one distribution manifest`);
  }
  const [manifest] = manifests;
  const name = manifest === manifestPath(current) ? current : legacy;
  const { name: declaredName, version } = JSON.parse(git("show", `${revision}:${manifest}`));
  if (declaredName !== name) {
    throw Error(`${revision}: ${manifest} must declare the plugin name ${name}`);
  }
  const match = typeof version === "string" && semver.exec(version);
  if (!match || match[0] !== version || match[4]?.split(".").some((id) => /^0[0-9]+$/.test(id))) {
    throw Error(`${revision}: ${manifest} must contain a valid SemVer version`);
  }
  return { name, version };
}

try {
  const [mode, first, second, ...rest] = process.argv.slice(2);
  if (mode === "changes" && first && second && rest.length === 0) {
    const base = commit(first);
    const head = commit(second);
    const previous = distributionAt(base);
    const { name, version } = distributionAt(head);
    if (previous.name === current && name !== current) {
      throw Error("Yoroshu distribution cannot switch back to the legacy plugin");
    }
    // The rename starts a separate distribution at the same version number.
    const renamed = previous.name === legacy && name === current;
    const changed = git("diff", "--name-only", "--no-renames", base, head, "--", ...distributionPaths);
    if (changed && !renamed && previous.version === version) {
      throw Error(`${name} distribution changed without updating version ${version}`);
    }
    console.log(`${name} version check passed (${version})`);
  } else if (mode === "tag" && first?.startsWith("v") && second === undefined) {
    const target = commit(`refs/tags/${first}`);
    const { name, version } = distributionAt(target);
    const expected = `v${version}`;
    if (first !== expected) throw Error(`Tag ${first} does not match manifest version ${expected} at ${target}`);
    console.log(`Tag ${first} matches the ${name} manifest at ${target}`);
  } else {
    throw Error("Usage: node scripts/check-version.mjs changes BASE HEAD | tag vX.Y.Z");
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
