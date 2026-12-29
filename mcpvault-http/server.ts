#!/usr/bin/env node

import { existsSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs } from "../src/cli.js";
import { createVaultHttpServer } from "./http.js";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageJsonPath = existsSync(join(scriptDir, "package.json"))
  ? join(scriptDir, "package.json")
  : join(scriptDir, "../../package.json"); // compiled to build/mcpvault-http/
const VERSION: string = JSON.parse(readFileSync(packageJsonPath, "utf-8")).version;

const cliArgs = process.argv.slice(2);

if (cliArgs[0] === "--version" || cliArgs[0] === "-v") {
  console.log(VERSION);
  process.exit(0);
}

if (cliArgs[0] === "--help" || cliArgs[0] === "-h") {
  console.log(`
mcpvault-http v${VERSION}

Serve an Obsidian vault to MCP clients over Streamable HTTP

Usage:
  mcpvault-http [vault-path] [--read-only[=true|false]] [--disable-tools LIST]... [--exclude <subtree>]...

Environment variables:
  MCPVAULT_API_KEY       Key clients send in the X-API-Key header
  MCPVAULT_API_KEY_FILE  File containing the key. Set this or MCPVAULT_API_KEY
  MCPVAULT_HOST          Address to listen on (default 127.0.0.1)
  MCPVAULT_PORT          Port to listen on (default 3000)
  MCPVAULT_VAULT_PATH    Vault path when none is given (default: current directory)
`);
  process.exit(0);
}

function readApiKey(): string {
  const { MCPVAULT_API_KEY: value, MCPVAULT_API_KEY_FILE: file } = process.env;
  if (value && file) throw new Error("Set MCPVAULT_API_KEY or MCPVAULT_API_KEY_FILE, not both");
  const key = file ? readFileSync(file, "utf-8").trim() : value;
  if (!key) throw new Error("Set MCPVAULT_API_KEY or MCPVAULT_API_KEY_FILE to the key clients will send in X-API-Key");
  return key;
}

function readPort(): number {
  const port = Number(process.env.MCPVAULT_PORT || "3000");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("MCPVAULT_PORT must be a number between 0 and 65535");
  }
  return port;
}

function fail(error: unknown): never {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

try {
  const { vaultPathArg, ...options } = parseCliArgs(cliArgs);
  const vaultPath = resolve(vaultPathArg || process.env.MCPVAULT_VAULT_PATH || process.cwd());
  if (!statSync(vaultPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Vault path is not a directory: ${vaultPath}`);
  }
  const host = process.env.MCPVAULT_HOST || "127.0.0.1";
  const http = createVaultHttpServer(vaultPath, { ...options, apiKey: readApiKey(), version: VERSION });

  http.server.once("error", fail);
  http.server.listen(readPort(), host, () => {
    const { port } = http.server.address() as AddressInfo;
    console.log(`mcpvault v${VERSION} listening on http://${host.includes(":") ? `[${host}]` : host}:${port}/mcp`);
  });

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    await http.close().catch(fail);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} catch (error) {
  fail(error);
}
