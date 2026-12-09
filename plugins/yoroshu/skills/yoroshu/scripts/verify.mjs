import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readFileSync,
  readlinkSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

const version = 1;
const status = { passed: 0, failed: 1, unverified: 2 };

function git({ root, file }, ...args) {
  // File-backed stdout works in sandboxes that disallow Node's IPC pipes.
  const output = join(dirname(file), `.git-${randomUUID()}.tmp`);
  const fd = openSync(output, "wx", 0o600);
  try {
    execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", fd, "inherit"] });
    return readFileSync(output);
  } finally {
    closeSync(fd);
    rmSync(output, { force: true });
  }
}

function inside(root, path) {
  const name = relative(root, path);
  return !isAbsolute(name) && name !== ".." && !name.startsWith(".." + sep);
}

function repoPath(path) {
  return typeof path === "string" && !path.includes("\0") &&
    path.split("/").every((part) => part && part !== "." && part !== ".." &&
      part.toLowerCase() !== ".git") && !isAbsolute(path);
}

function readPlan(filename) {
  const file = realpathSync(filename);
  const { repo, include = [], checks } = JSON.parse(readFileSync(file, "utf8"));
  if (typeof repo !== "string" || !isAbsolute(repo)) {
    throw new Error("repo must be the absolute path to a Git worktree root");
  }
  const root = realpathSync(repo);
  if (inside(root, file)) {
    throw new Error("place the plan outside the Git worktree");
  }
  if (!Array.isArray(include) || !include.every(repoPath)) {
    throw new Error("include must list Git-root-relative file paths");
  }
  if (!Array.isArray(checks) || checks.length === 0) {
    throw new Error("at least one required check is needed");
  }
  const ids = new Set();
  for (const { id, cwd, argv } of checks) {
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) ||
        (cwd !== "." && !repoPath(cwd)) || !Array.isArray(argv) ||
        typeof argv[0] !== "string" || !argv[0] ||
        !argv.every((arg) => typeof arg === "string" && !arg.includes("\0"))) {
      throw new Error("each check needs a unique id, a relative cwd and a nonempty argv");
    }
    ids.add(id);
  }
  return { root, include, checks, file };
}

function* nulRecords(bytes) {
  for (let start = 0; start < bytes.length;) {
    const end = bytes.indexOf(0, start);
    yield bytes.subarray(start, end);
    start = end + 1;
  }
}

function statIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    return null;
  }
}

function fileState(prefix, path, buffer) {
  // Keep Git's byte paths intact and avoid traversing directory symlinks.
  for (let end = path.indexOf(47); end !== -1; end = path.indexOf(47, end + 1)) {
    if (!statIfPresent(Buffer.concat([prefix, path.subarray(0, end)]))?.isDirectory()) {
      return ["missing"];
    }
  }

  const absolute = Buffer.concat([prefix, path]);
  const stat = statIfPresent(absolute);
  if (!stat) return ["missing"];
  if (stat.isSymbolicLink()) return ["symlink", readlinkSync(absolute, { encoding: "hex" })];
  if (!stat.isFile()) throw new Error("verification targets must be regular files or symlinks");

  const fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new Error("verification target stopped being a regular file");
    const hash = createHash("sha256");
    for (let count; (count = readSync(fd, buffer)) > 0;) {
      hash.update(buffer.subarray(0, count));
    }
    return ["file", opened.mode & 0o111, hash.digest("hex")];
  } finally {
    closeSync(fd);
  }
}

function snapshot(plan) {
  const { root, include } = plan;
  const gitRoot = git(plan, "rev-parse", "--show-toplevel").toString().slice(0, -1);
  if (root !== gitRoot) throw new Error("repo must point to the Git worktree root");
  const paths = new Set(include.map((name) => Buffer.from(name).toString("hex")));
  for (const entry of nulRecords(git(plan, "ls-files", "--cached", "--stage", "-z"))) {
    if (entry.subarray(0, 6).toString() === "160000") {
      throw new Error("Git submodules are outside the supported verification scope");
    }
    paths.add(entry.subarray(entry.indexOf(9) + 1).toString("hex"));
  }
  for (const path of nulRecords(git(plan, "ls-files", "--others", "--exclude-standard", "-z"))) {
    if (path.at(-1) === 47) throw new Error("nested Git repositories are outside the verification scope");
    paths.add(path.toString("hex"));
  }

  const hash = createHash("sha256");
  const prefix = Buffer.from(root.endsWith(sep) ? root : root + sep);
  const buffer = Buffer.alloc(64 * 1024);
  for (const name of [...paths].sort()) {
    hash.update(JSON.stringify([name, ...fileState(prefix, Buffer.from(name, "hex"), buffer)]));
  }
  return hash.digest("hex");
}

function recordPath(plan, id) {
  return join(dirname(plan.file), `${basename(plan.file)}.${id}.result.json`);
}

function writeRecord(path, record) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(record) + "\n", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function workingDirectory(plan, check) {
  const cwd = realpathSync(join(plan.root, check.cwd));
  if (!inside(plan.root, cwd) || !statSync(cwd).isDirectory()) {
    throw new Error("check cwd must be a directory within the worktree");
  }
  return cwd;
}

function command(plan, check) {
  return {
    id: check.id,
    cwd: workingDirectory(plan, check),
    argvSha256: createHash("sha256").update(JSON.stringify(check.argv)).digest("hex"),
  };
}

function execute(cwd, [program, ...args]) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, stdio: "inherit" });
    child.once("error", (error) => resolve({ error: error.code ?? "spawn-error" }));
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });
}

function verdict(identity, target, record) {
  if (record?.version !== version || JSON.stringify(record.command) !== JSON.stringify(identity)) {
    return ["unverified", "missing, unreadable, or different command"];
  }
  if (record.result?.error || record.result?.signal || !Number.isInteger(record.result?.exitCode)) {
    return ["unverified", record.result?.error ?? record.result?.signal ?? "execution incomplete"];
  }
  if (record.before !== target || record.after !== target) {
    return ["unverified", "verification target changed"];
  }
  return [record.result.exitCode === 0 ? "passed" : "failed", `exit ${record.result.exitCode}`];
}

function report(id, [state, reason]) {
  console.log(JSON.stringify({ id, state, reason }));
  return status[state];
}

async function run(plan, check) {
  const path = recordPath(plan, check.id);
  const record = { version, command: null, before: null, after: null, result: null };
  writeRecord(path, record);
  let reason;
  try {
    record.command = command(plan, check);
    record.before = snapshot(plan);
    writeRecord(path, record);
    record.result = await execute(record.command.cwd, check.argv);
    // Keep the actual exit result even if taking the second snapshot fails.
    record.after = snapshot(plan);
    if (workingDirectory(plan, check) !== record.command.cwd) {
      throw new Error("check cwd changed during execution");
    }
  } catch (error) {
    reason = error.message;
    record.after = null;
  }
  writeRecord(path, record);
  const outcome = reason ? ["unverified", reason] : verdict(record.command, record.after, record);
  return report(check.id, outcome);
}

function checkAll(plan) {
  let target;
  try {
    target = snapshot(plan);
  } catch (error) {
    for (const { id } of plan.checks) report(id, ["unverified", error.message]);
    return status.unverified;
  }
  let result = status.passed;
  for (const check of plan.checks) {
    let outcome;
    try {
      const identity = command(plan, check);
      const record = JSON.parse(readFileSync(recordPath(plan, check.id), "utf8"));
      outcome = verdict(identity, target, record);
    } catch (error) {
      outcome = ["unverified", error.code === "ENOENT" || error instanceof SyntaxError
        ? "missing or unreadable evidence or cwd"
        : error.message];
    }
    result = Math.max(result, report(check.id, outcome));
  }
  return result;
}

try {
  const [action, file, id, ...extra] = process.argv.slice(2);
  if (!file || extra.length || !(action === "run" && id || action === "check" && id === undefined)) {
    throw new Error("usage: verify.mjs run PLAN CHECK_ID | verify.mjs check PLAN");
  }
  const plan = readPlan(file);
  if (action === "check") {
    process.exitCode = checkAll(plan);
  } else {
    const check = plan.checks.find((entry) => entry.id === id);
    if (!check) throw new Error("unknown check id");
    process.exitCode = await run(plan, check);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = status.unverified;
}
