import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, ftruncateSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

const header = "# Yoroshu knowledge\n";
const entry = /^- \*\*(Confirmed|Tentative)\*\* \[([a-z0-9][a-z0-9-]{0,79})\] ([^\n]+) \| ([^\n]+) \| ([^\n]+)$/u;
const topicPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const revisionPattern = /^(missing|[a-f0-9]{64})$/;

const previousDirs = [".yoroshu"];

function storage(root) {
  location(root, []);
  if (!lstat(join(root, ".git"))) return { base: root, dirs: previousDirs };
  function git(...args) {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (result.status !== 0) throw new Error("cannot resolve Git storage");
    return result.stdout.replace(/\n$/, "");
  }
  if (realpathSync(git("rev-parse", "--show-toplevel")) !== realpathSync(root)) {
    throw new Error("expected worktree root");
  }
  const common = realpathSync(git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  const config = join(common, "config");
  if (!lstat(config)?.isFile()) throw new Error("unsafe Git configuration");
  const setting = spawnSync("git", [
    "config", "--file", config, "--no-includes", "--null", "--get-all", "yoroshu.publishTo",
  ], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  // git config --get-all returns 1 for an absent key.
  if (setting.status !== 1) {
    const publishTo = setting.stdout?.slice(0, -1);
    if (setting.status !== 0 || !publishTo || /[\s\p{Cc}\p{Cf}?#]/u.test(publishTo) ||
        /:\/\/[^/]*@/.test(publishTo)) {
      throw new Error("invalid publication setting");
    }
    return { base: root, dirs: previousDirs, mode: "git", publishTo };
  }
  // Only a conventional checkout has a stable working directory above .git.
  // Never create a local file in a disposable linked worktree.
  const base = dirname(common);
  if (basename(common) === ".git" && git("-C", base, "rev-parse", "--is-bare-repository") === "false" &&
      realpathSync(git("-C", base, "rev-parse", "--show-toplevel")) === base) {
    return { base, dirs: [".yoroshu", "local"], mode: "local", inCheckout: true };
  }
  const key = createHash("sha256").update(common).digest("hex");
  return { base: homedir(), dirs: [".local", "state", "yoroshu", key], mode: "local" };
}

let target;
function destination(create = false) {
  return location(target.base, target.dirs, create);
}
const legacyDirs = [".agents", "yoroshu"];
const currentPath = ".yoroshu/knowledge.md";
const legacyPath = ".agents/yoroshu/knowledge.md";
const decoder = new TextDecoder("utf-8", { fatal: true });

function lstat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function location(root, dirs, create = false) {
  if (!isAbsolute(root) || !lstatSync(root).isDirectory()) {
    throw new Error("invalid project root");
  }
  const base = realpathSync(root);
  let dir = base;
  for (const name of dirs) {
    dir = join(dir, name);
    let stat = lstat(dir);
    if (!stat && create) {
      try {
        mkdirSync(dir, { mode: 0o700 });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      stat = lstatSync(dir);
    }
    if (!stat) break;
    if (!stat.isDirectory() || realpathSync(dir) !== dir) {
      throw new Error("unsafe knowledge directory");
    }
  }
  return join(base, ...dirs);
}

function snapshot(path, fd) {
  const stat = lstat(path);
  if (!stat && fd === undefined) return { revision: "missing", entries: [] };
  if (!stat?.isFile() || stat.nlink !== 1) throw new Error("unsafe knowledge file");
  const handle = fd ?? openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let data;
  try {
    const opened = fstatSync(handle);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1) {
      throw new Error("knowledge file changed");
    }
    data = readFileSync(handle);
  } finally {
    if (fd === undefined) closeSync(handle);
  }
  const lines = decoder.decode(data).replaceAll("\r\n", "\n");
  if (!lines.startsWith(header) || !lines.endsWith("\n")) {
    throw new Error("invalid knowledge format");
  }
  const entries = lines.slice(header.length).split("\n").filter(Boolean).map((line) => line.match(entry));
  if (entries.some((match) => !match)) throw new Error("invalid knowledge entry");
  return { revision: createHash("sha256").update(data).digest("hex"), entries, size: data.length };
}

const sensitive = [
  /-----BEGIN [^-]*PRIVATE KEY-----/iu,
  /\b(?:authorization\s*:|bearer\s+\S+|(?:[\w-]*(?:password|passwd|secret|token|api[-_ ]?key))\s*[:=]\s*\S)/iu,
  /\b(?:github_pat_|gh[pousr]_|sk-(?:proj-)?|AKIA|ASIA)[A-Za-z0-9_-]{12,}/u,
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu,
  /[a-z][a-z0-9+.-]*:\/\/[^/\s]+:[^/\s]+@/iu,
];

function candidate(value) {
  const { status, topic, note, basis, applies } = value;
  const fields = [note, basis, applies];
  if (!["Confirmed", "Tentative"].includes(status) ||
      typeof topic !== "string" || !topicPattern.test(topic) ||
      fields.some((field) => typeof field !== "string" || field.trim() !== field ||
        !field || field.length > 400 || /[|<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(field))) {
    throw new Error("invalid candidate");
  }
  if (sensitive.some((pattern) => pattern.test([topic, ...fields].join(" ")))) {
    throw new Error("candidate contains sensitive information");
  }
  return `- **${status}** [${topic}] ${note} | ${basis} | ${applies}\n`;
}

function normalize(text) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function overlap(entries, topic, note) {
  const normalized = normalize(note);
  if (entries.some((match) => normalize(match[3]) === normalized)) return "duplicate";
  if (entries.some((match) => match[2] === topic)) return "conflict";
}

function protectLocalStore(dir) {
  const ignore = join(dir, ".gitignore");
  const tracked = spawnSync("git", ["ls-files", "--", ".yoroshu/local/.gitignore", ".yoroshu/local/knowledge.md"],
    { cwd: target.base, stdio: ["ignore", "pipe", "ignore"] });
  if (tracked.status !== 0 || tracked.stdout.length) {
    throw new Error("local knowledge path must be untracked and ignored");
  }
  if (!lstat(ignore)) writeFileSync(ignore, "*\n", { flag: "wx", mode: 0o600 });
  // A pre-existing ignore file may have different rules. Never replace it
  // or append to a path already tracked by the primary checkout.
  if (!lstat(ignore)?.isFile() ||
      spawnSync("git", ["check-ignore", "-q", "--", ".yoroshu/local/knowledge.md"],
        { cwd: target.base, stdio: "ignore" }).status !== 0) {
    throw new Error("local knowledge path must be untracked and ignored");
  }
}

function update(root, expected, select) {
  const dir = destination(true);
  const path = join(dir, "knowledge.md");
  const lock = join(dir, ".knowledge.lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    destination();
    if (target.inCheckout) protectLocalStore(dir);
    const before = snapshot(path);
    if (expected !== before.revision) throw new Error("knowledge changed since review");
    const { lines, outcome } = select(before.entries);
    if (!lines.length) return outcome;
    const content = lines.join("");
    if (before.revision === "missing") {
      const temporary = join(lock, "new.md");
      try {
        writeFileSync(temporary, `${header}\n${content}`, { flag: "wx", mode: 0o600 });
        destination();
        linkSync(temporary, path);
      } finally {
        if (lstat(temporary)) unlinkSync(temporary);
      }
    } else {
      const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        destination();
        if (snapshot(path, fd).revision !== expected) throw new Error("knowledge changed since review");
        const bytes = Buffer.from(content);
        if (writeSync(fd, bytes) !== bytes.length) {
          ftruncateSync(fd, before.size);
          throw new Error("incomplete knowledge append");
        }
      } finally {
        closeSync(fd);
      }
    }
    return outcome;
  } finally {
    rmdirSync(lock);
  }
}

function append(root, expected, value) {
  if (!value || typeof value !== "object") throw new Error("invalid candidate");
  const line = candidate(value);
  return update(root, expected, (entries) => overlap(entries, value.topic, value.note)
    ? { lines: [], outcome: { state: "duplicate" } }
    : { lines: [line], outcome: { state: "saved" } });
}

function readLegacy(root, previous = false) {
  try {
    return snapshot(join(location(root, previous ? previousDirs : legacyDirs), "knowledge.md"));
  } catch (error) {
    // Store only an error code or helper message, never the OS path.
    throw Object.assign(new Error(error.code ?? error.message), { knowledgePath: previous ? currentPath : legacyPath });
  }
}

function status(root) {
  const { revision } = snapshot(join(destination(), "knowledge.md"));
  function source(previous) {
    try {
      return { revision: readLegacy(root, previous).revision };
    } catch (error) {
      return skipped(error);
    }
  }
  const result = { revision, legacy: source(false) };
  if (target.mode) result.mode = target.mode;
  if (target.publishTo) result.publishTo = target.publishTo;
  if (target.mode === "local") {
    result.path = join(destination(), "knowledge.md");
    result.previous = source(true);
  }
  return result;
}

function migrate(root, expected, expectedLegacy, topics, previous) {
  if (previous && target.mode !== "local") throw new Error("invalid migration source");
  if (!Array.isArray(topics) || !topics.length ||
      topics.some((topic) => typeof topic !== "string" || !topicPattern.test(topic))) {
    throw new Error("expected an array of reviewed legacy topics");
  }
  const legacy = readLegacy(root, previous);
  if (legacy.revision !== expectedLegacy) {
    throw Object.assign(new Error("legacy knowledge changed since review"), { knowledgePath: previous ? currentPath : legacyPath });
  }
  const selected = new Set(topics);
  const entries = legacy.entries.filter((match) => selected.has(match[2]));
  if (new Set(entries.map((match) => match[2])).size !== selected.size) {
    throw Object.assign(new Error("reviewed legacy topic not found"), { knowledgePath: previous ? currentPath : legacyPath });
  }
  return update(root, expected, (existing) => {
    const lines = [];
    const outcome = { state: "unchanged", imported: 0, duplicates: 0, conflicts: 0, rejected: 0 };
    for (const match of entries) {
      const [, status, topic, note, basis, applies] = match;
      let line;
      try {
        line = candidate({ status, topic, note, basis, applies });
      } catch {
        outcome.rejected++;
        continue;
      }
      const relation = overlap(existing, topic, note);
      if (relation === "duplicate") outcome.duplicates++;
      else if (relation === "conflict") outcome.conflicts++;
      else {
        lines.push(line);
        existing.push(match);
        outcome.imported++;
      }
    }
    if (lines.length) outcome.state = "migrated";
    return { lines, outcome };
  });
}

function input() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    throw new Error("invalid candidate JSON");
  }
}

function skipped(error) {
  return { state: "skipped", path: error.knowledgePath ?? (target?.mode === "local" ? "local knowledge store" : currentPath), reason: error.code ?? error.message };
}

try {
  const [action, root, revision, legacyRevision, ...extra] = process.argv.slice(2);
  if (root) target = storage(root);
  if (action === "status" && root && revision === undefined) {
    console.log(JSON.stringify(status(root)));
  } else if (action === "append" && root && revisionPattern.test(revision ?? "") && legacyRevision === undefined) {
    console.log(JSON.stringify(append(root, revision, input())));
  } else if (["migrate", "migrate-previous"].includes(action) && root && revisionPattern.test(revision ?? "") &&
      /^[a-f0-9]{64}$/.test(legacyRevision ?? "") && !extra.length) {
    console.log(JSON.stringify(migrate(root, revision, legacyRevision, input(), action === "migrate-previous")));
  } else {
    throw new Error("usage: knowledge.mjs status ROOT | append ROOT REVISION | (migrate|migrate-previous) ROOT REVISION SOURCE_REVISION");
  }
} catch (error) {
  // OS errors can contain user paths. Invalid input must never be echoed.
  console.error(JSON.stringify(skipped(error)));
  process.exitCode = 1;
}
