import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function studySignal() {
  const controller = new AbortController();
  for (const name of ["SIGINT", "SIGTERM"]) {
    process.on(name, () => controller.abort(new Error("Study interrupted by " + name)));
  }
  return controller.signal;
}

export async function withServer({ executable, args, cwd, env, stderr = "ignore", clientInfo }, work) {
  const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", stderr] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let sequence = 0;
  let failure;
  let receive = () => {};
  function fail(error) {
    failure ??= error;
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
  }
  const closed = new Promise(resolve => child.once("close", resolve));
  child.on("close", (code, signal) => fail(new Error("app-server closed: " + (signal || code))));
  child.on("error", fail);
  child.stdin.on("error", fail);

  function send(message) {
    child.stdin.write(JSON.stringify(message) + "\n");
  }
  function rpc(method, params) {
    if (failure) return Promise.reject(failure);
    const id = ++sequence;
    let timeout;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      timeout = setTimeout(() => reject(new Error(method + " timed out")), 10000);
      send({ id, method, params });
    }).finally(() => {
      clearTimeout(timeout);
      pending.delete(id);
    });
  }
  lines.on("line", line => {
    try {
      const message = JSON.parse(line);
      if (message.method && message.id != null) {
        send({ id: message.id, error: { code: -32601, message: "Unsupported study request" } });
      } else if (message.method) {
        receive(message);
      } else {
        const request = pending.get(message.id);
        if (!request) return;
        if (message.error) {
          request.reject(new Error("RPC " + message.error.code + ": " + message.error.message));
        } else if (Object.hasOwn(message, "result")) {
          request.resolve(message.result);
        } else {
          request.reject(new Error("Malformed app-server response"));
        }
      }
    } catch (error) {
      fail(error);
    }
  });

  try {
    await rpc("initialize", { clientInfo, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    return await work({
      rpc,
      onNotification(listener) { receive = listener; },
      checkConnection() { if (failure) throw failure; },
    });
  } finally {
    receive = () => {};
    child.stdin.end();
    const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
    await closed;
    clearTimeout(timeout);
    lines.close();
  }
}

// Each scope owns a single fresh root. Resumed IDs and notification IDs never
// enter this scope's archive operation.
export async function withStudyThread({ ephemeral, archive, report }, work) {
  let started = false;
  let ownedId;
  let needsArchive = !ephemeral;
  let studyError;
  try {
    return await work(async (rpc, params) => {
      if (started) throw new Error("Study thread already requested");
      started = true;
      let result;
      try {
        result = await rpc("thread/start", { ...params, ephemeral });
      } catch (error) {
        if (!ephemeral) report({ archive: "unverified", reason: "thread/start: " + error.message });
        throw error;
      }
      if (typeof result?.thread?.id !== "string" || !result.thread.id) {
        const error = new Error("thread/start did not return a thread ID");
        if (!ephemeral) report({ archive: "unverified", reason: error.message });
        throw error;
      }
      ownedId = result.thread.id;
      if (ephemeral && (result.thread.ephemeral === false || result.thread.path)) {
        needsArchive = true;
        throw new Error("app-server did not honor ephemeral for " + ownedId);
      }
      return result;
    });
  } catch (error) {
    studyError = error;
    throw error;
  } finally {
    if (ownedId && needsArchive) {
      let result;
      try {
        await archive(ownedId);
        result = { threadId: ownedId, archive: "archived" };
      } catch (error) {
        result = { threadId: ownedId, archive: "failed", reason: error.message };
        report(result);
        const archiveError = new Error("thread/archive failed for " + ownedId + ": " + error.message, { cause: error });
        if (studyError) throw new AggregateError([studyError, archiveError], archiveError.message);
        throw archiveError;
      }
      report(result);
    }
  }
}
