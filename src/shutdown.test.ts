import { test, expect } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

// Issue #159: the stdio server never exited when its transport closed
// (client disconnect, host with no MCP lifecycle controls), leaving
// orphaned processes behind. These tests spawn the real entry point and
// verify it exits promptly on stdin EOF and on termination signals.

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
// Exercise the actual published entry point (dist/server.js), which is what
// real MCP hosts spawn. Requires `npm run build` to have run first.
const builtServer = join(repoRoot, "dist", "server.js");

async function spawnServer(vaultPath: string): Promise<ChildProcessWithoutNullStreams> {
  return spawn(process.execPath, [builtServer, vaultPath], {
    cwd: repoRoot,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

// Send an MCP initialize request and resolve once the server answers it.
// A response proves the entry point booted and the stdio transport is live,
// so the shutdown signal that follows can't race process startup.
function waitForReady(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      child.stdout.off("data", onData);
      reject(new Error(`server did not answer initialize within ${timeoutMs}ms`));
    }, timeoutMs);

    function onData(chunk: Buffer) {
      buffer += chunk.toString("utf8");
      for (const line of buffer.split("\n")) {
        if (!line.trim()) continue;
        try {
          if (JSON.parse(line).id === 1) {
            clearTimeout(timer);
            child.stdout.off("data", onData);
            resolve();
            return;
          }
        } catch {
          // Partial line; wait for more data.
        }
      }
    }

    child.stdout.on("data", onData);
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "shutdown-test", version: "0.0.0" },
        },
      }) + "\n",
    );
  });
}

function waitForExit(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);

    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

test("stdio server exits when the client closes stdin (EOF)", async () => {
  const vaultPath = await mkdtemp(join(tmpdir(), "mcpvault-shutdown-"));
  const child = await spawnServer(vaultPath);

  try {
    await waitForReady(child, 15000);
    const exitPromise = waitForExit(child, 4000);
    child.stdin.end();

    const exitCode = await exitPromise;
    expect(exitCode).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(vaultPath, { recursive: true }).catch(() => {});
  }
}, 30000);

test("stdio server exits on SIGTERM", async () => {
  const vaultPath = await mkdtemp(join(tmpdir(), "mcpvault-shutdown-"));
  const child = await spawnServer(vaultPath);

  try {
    await waitForReady(child, 15000);
    const exitPromise = waitForExit(child, 4000);
    child.kill("SIGTERM");

    const exitCode = await exitPromise;
    expect(exitCode).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(vaultPath, { recursive: true }).catch(() => {});
  }
}, 30000);
