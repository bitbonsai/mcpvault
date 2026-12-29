import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createVaultHttpServer, type HttpServerOptions, type VaultHttpServer } from "./http.js";

const apiKey = "http-test-key";
const serverArgs = ["--import", "tsx", fileURLToPath(new URL("./server.ts", import.meta.url))];
let vault: string;
let running: VaultHttpServer[] = [];
let clients: Client[] = [];

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), "mcpvault-http-"));
  await writeFile(join(vault, "note.md"), "needle\n");
});

afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await Promise.all(running.map((http) => http.close()));
  clients = [];
  running = [];
  await rm(vault, { recursive: true, force: true });
});

async function start(options: Partial<HttpServerOptions> = {}, port = 0) {
  const http = createVaultHttpServer(vault, { apiKey, version: "1.2.3", ...options });
  await new Promise<void>((resolve) => http.server.listen(port, "127.0.0.1", resolve));
  running.push(http);
  return { http, url: `http://127.0.0.1:${(http.server.address() as AddressInfo).port}` };
}

async function connect(url: string) {
  const client = new Client({ name: "http-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: { headers: { "X-API-Key": apiKey } },
  }));
  clients.push(client);
  return client;
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "X-API-Key": apiKey,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

test("requires the API key for everything except the health check", async () => {
  const { url } = await start();
  for (const key of ["wrong", "", "x".repeat(apiKey.length), `${apiKey}x`]) {
    expect((await post(url, listTools, { "X-API-Key": key })).status).toBe(401);
  }
  expect((await fetch(`${url}/mcp`, { method: "POST" })).status).toBe(401);
  expect((await fetch(`${url}/other`)).status).toBe(401);
  expect((await fetch(`${url}/mcp-other`, { headers: { "X-API-Key": apiKey } })).status).toBe(404);

  const health = await fetch(`${url}/health`);
  expect(await health.json()).toEqual({ status: "ok", version: "1.2.3" });
  expect(() => createVaultHttpServer(vault, { apiKey: "" })).toThrow(/API key/);
});

test("answers CORS preflight requests without a key", async () => {
  const { url } = await start();
  const response = await fetch(`${url}/mcp`, {
    method: "OPTIONS",
    headers: { "Access-Control-Request-Headers": "x-api-key,mcp-protocol-version" },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(response.headers.get("access-control-allow-headers")).toBe("x-api-key,mcp-protocol-version");
});

test("a client keeps working after the server restarts", async () => {
  const first = await start();
  const client = await connect(first.url);
  expect((await client.listTools()).tools).toHaveLength(18);

  await first.http.close();
  running = [];
  await start({}, Number(new URL(first.url).port));
  // The first attempt may reuse a socket the old server closed, so allow a retry.
  const read = await vi.waitFor(() => client.callTool({ name: "read_note", arguments: { path: "note.md" } }));
  expect(JSON.stringify(read.content)).toContain("needle");
});

test("serves handshake-era clients, including ones that send an old session ID", async () => {
  const { url } = await start();
  const initialize = await post(url, {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } },
  });
  expect(initialize.status).toBe(200);
  expect(await initialize.text()).toContain("2025-06-18");
  expect((await post(url, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);

  const tools = await post(url, listTools, { "Mcp-Session-Id": "expired", "MCP-Protocol-Version": "2025-06-18" });
  expect(tools.status).toBe(200);
  expect(await tools.text()).toContain("read_note");
});

test("read-only mode, disabled tools and exclusions apply over HTTP", async () => {
  await writeFile(join(vault, "hidden.md"), "needle\n");
  const { url } = await start({ readOnly: true, disabledTools: ["get_vault_stats"], excludePaths: ["hidden.md"] });
  const client = await connect(url);
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  expect(names).not.toContain("write_note");
  expect(names).not.toContain("get_vault_stats");

  const write = await client.callTool({ name: "write_note", arguments: { path: "note.md", content: "changed" } });
  expect(write.isError).toBe(true);
  expect(await readFile(join(vault, "note.md"), "utf-8")).toBe("needle\n");

  const search = await client.callTool({ name: "search_notes", arguments: { query: "needle" } });
  expect(JSON.stringify(search.content)).not.toContain("hidden.md");
});

test("responses do not reveal the vault's location", async () => {
  const { url } = await start();
  const client = await connect(url);
  for (const [name, args] of [
    ["search_notes", { query: "needle" }],
    ["read_note", { path: "missing.md" }],
    ["list_directory", { path: "missing" }],
    ["get_notes_info", { paths: ["missing.md"] }],
    ["read_multiple_notes", { paths: ["missing.md"] }],
    ["patch_note", { path: "missing.md", oldString: "a", newString: "b" }],
    ["delete_note", { path: "missing.md", confirmPath: "missing.md" }],
    ["move_note", { oldPath: "missing.md", newPath: "new.md" }],
  ] as const) {
    const text = JSON.stringify(await client.callTool({ name, arguments: args }));
    expect(text, name).not.toContain(vault);
    expect(text, name).not.toContain(encodeURIComponent(vault));
  }
});

test("concurrent edits from separate requests are all kept", async () => {
  const { url } = await start();
  const editors = await Promise.all([connect(url), connect(url)]);
  const lines = Array.from({ length: 20 }, (_, index) => `line-${index}-end`);
  await Promise.all(lines.map((line, index) => editors[index % 2]!.callTool({
    name: "write_note", arguments: { path: "note.md", content: `${line}\n`, mode: "append" },
  })));
  const content = await readFile(join(vault, "note.md"), "utf-8");
  for (const line of lines) expect(content).toContain(line);
});

test("the command reads the key from a file and exits cleanly on SIGTERM", async () => {
  const keyFile = join(vault, "key.txt");
  await writeFile(keyFile, `${apiKey}\n`);
  const env = { ...process.env, MCPVAULT_API_KEY: "", MCPVAULT_API_KEY_FILE: keyFile, MCPVAULT_PORT: "0" };
  const child = spawn(process.execPath, [...serverArgs, vault, "--read-only"], { env });
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = "";
      const inspect = (chunk: Buffer) => {
        output += chunk;
        const match = /listening on (http:\S+)\/mcp/.exec(output);
        if (match) resolve(match[1]!);
      };
      child.stdout.on("data", inspect);
      child.stderr.on("data", inspect);
      child.once("exit", (code) => reject(new Error(`exited early (${code}): ${output}`)));
    });
    const tools = await (await post(url, listTools)).text();
    expect(tools).toContain("read_note");
    expect(tools).not.toContain("write_note");
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
  } finally {
    child.kill("SIGKILL");
  }

  const both = spawnSync(process.execPath, [...serverArgs, vault], { env: { ...env, MCPVAULT_API_KEY: "x" }, encoding: "utf-8" });
  expect(both.status).toBe(1);
  expect(both.stderr).toContain("not both");
}, 15000);

test("package.json lists everything the bundled server code needs", async () => {
  const read = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf-8"));
  const [http, root] = await Promise.all([read("./package.json"), read("../package.json")]);
  const { "@modelcontextprotocol/node": node, ...shared } = http.dependencies;
  expect(shared).toEqual(root.dependencies);
  expect(node).toBe(root.devDependencies["@modelcontextprotocol/node"]);
  expect(http.version).toBe(root.version);
});
