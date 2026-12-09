import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";

const header = "# Yoroshu knowledge\n";
const entry = /^- \*\*(Confirmed|Tentative)\*\* \[([a-z0-9][a-z0-9-]{0,79})\] ([^\n]+) \| ([^\n]+) \| ([^\n]+)$/u;
const decoder = new TextDecoder("utf-8", { fatal: true });

function lstat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function location(root, create = false) {
  if (!isAbsolute(root) || !lstatSync(root).isDirectory()) {
    throw new Error("invalid project root");
  }
  let dir = realpathSync(root);
  for (const name of [".agents", "yoroshu"]) {
    dir = join(dir, name);
    let stat = lstat(dir);
    if (!stat && create) {
      try {
        mkdirSync(dir);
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
  return join(realpathSync(root), ".agents", "yoroshu");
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
  return { revision: createHash("sha256").update(data).digest("hex"), entries };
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
      typeof topic !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(topic) ||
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

function append(root, expected, value) {
  const line = candidate(value);
  const dir = location(root, true);
  const path = join(dir, "knowledge.md");
  const lock = join(dir, ".knowledge.lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    location(root);
    const before = snapshot(path);
    if (expected !== before.revision) throw new Error("knowledge changed since review");
    if (before.entries.some((match) => match[2] === value.topic ||
      normalize(match[3]) === normalize(value.note))) {
      return "duplicate";
    }
    if (before.revision === "missing") {
      const temporary = join(lock, "new.md");
      try {
        writeFileSync(temporary, `${header}\n${line}`, { flag: "wx", mode: 0o600 });
        location(root);
        linkSync(temporary, path);
      } finally {
        if (lstat(temporary)) unlinkSync(temporary);
      }
    } else {
      const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        location(root);
        if (snapshot(path, fd).revision !== expected) throw new Error("knowledge changed since review");
        const bytes = Buffer.from(line);
        if (writeSync(fd, bytes) !== bytes.length) throw new Error("incomplete knowledge append");
      } finally {
        closeSync(fd);
      }
    }
    return "saved";
  } finally {
    rmdirSync(lock);
  }
}

try {
  const [action, root, revision, ...extra] = process.argv.slice(2);
  if (extra.length || (action === "status" ? revision !== undefined :
    action !== "append" || !/^(missing|[a-f0-9]{64})$/.test(revision ?? ""))) {
    throw new Error("usage: knowledge.mjs status PROJECT_ROOT or append PROJECT_ROOT REVISION (JSON on stdin)");
  }
  if (action === "status") {
    console.log(JSON.stringify({ revision: snapshot(join(location(root), "knowledge.md")).revision }));
  } else {
    let value;
    try {
      value = JSON.parse(readFileSync(0, "utf8"));
    } catch {
      throw new Error("invalid candidate JSON");
    }
    if (!value || typeof value !== "object") throw new Error("invalid candidate");
    console.log(JSON.stringify({ state: append(root, revision, value) }));
  }
} catch (error) {
  // OS errors can contain user paths. Invalid input must never be echoed.
  const reason = error.code ?? error.message;
  console.error(JSON.stringify({ state: "skipped", reason }));
  process.exitCode = 1;
}
