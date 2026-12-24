#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, validateDisabledTools } from "./src/createServer.js";
import { parseCliArgs } from "./src/cli.js";
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join, resolve } from "path";
// Get package.json version (works from repo root via tsx and from dist/server.js)
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pkgPath = existsSync(join(__dirname, "package.json"))
    ? join(__dirname, "package.json")
    : join(__dirname, "../package.json");
const packageJson = JSON.parse(readFileSync(pkgPath, "utf-8"));
const VERSION = packageJson.version;
// Handle --version and --help flags
const cliArgs = process.argv.slice(2);
const firstArg = cliArgs[0];
if (firstArg === "--version" || firstArg === "-v") {
    console.log(VERSION);
    process.exit(0);
}
if (firstArg === "--help" || firstArg === "-h") {
    console.log(`
mcpvault v${VERSION}

Universal AI bridge for Obsidian vaults - connect any MCP-compatible assistant

Usage:
  npx @bitbonsai/mcpvault [vault-path] [--read-only[=true|false]] [--follow-symlinks[=true|false]] [--disable-tools LIST]... [--exclude <subtree>]...

Arguments:
  [vault-path]    Optional path to your Obsidian vault directory
                  Defaults to current working directory when omitted

Options:
  --version, -v   Show version number
  --help, -h      Show this help message
  --follow-symlinks  Follow links to external notes and directories (default false)
  --read-only     Expose read tools only and reject all vault mutations
                  May be passed alone, with true/false, or as --read-only=true
  --disable-tools LIST
                  Hide and reject comma-separated tool names (case-sensitive)
                  Repeat to disable more tools, including in read-only mode
  --exclude PATH  Hide a vault-relative subtree from search and directory listings
                  Repeat for multiple subtrees; direct read/write tools are unaffected

Examples:
  npx @bitbonsai/mcpvault
  npx @bitbonsai/mcpvault ~/Documents/MyVault
  npx @bitbonsai/mcpvault ./Vault
  npx @bitbonsai/mcpvault ./Vault --read-only
  npx @bitbonsai/mcpvault ./Vault --disable-tools delete_note,move_note,move_file
  npx @bitbonsai/mcpvault ./Vault --exclude Archive --exclude "Snapshots/Old"
  npx @bitbonsai/mcpvault /path/to/obsidian/vault
  npx @bitbonsai/mcpvault "/path/with spaces/Obsidian Vault"
`);
    process.exit(0);
}
// Remove runtime options before joining trailing args, preserving support for
// unquoted vault paths with spaces. When omitted, use the current directory.
const { vaultPathArg, readOnly, followSymlinks, disabledTools, excludePaths } = parseCliArgs(cliArgs);
validateDisabledTools(disabledTools);
const vaultPath = resolve(vaultPathArg || process.cwd());
// Serve both the legacy handshake-based protocol and MCP 2026-07-28 from the
// same process. The opening exchange selects the era for this connection.
const serverHandle = serveStdio(() => createServer(vaultPath, { version: VERSION, readOnly, followSymlinks, disabledTools, excludePaths }), { onerror: (error) => console.error(error) });
// Exit when the client disconnects (stdin EOF) or the process is asked to
// terminate. Hosts that don't send an MCP shutdown request otherwise leave
// this process running forever, orphaned once stdin closes (#159).
let isShuttingDown = false;
async function shutdown() {
    if (isShuttingDown)
        return;
    isShuttingDown = true;
    try {
        await serverHandle.close();
    }
    catch {
        // Best-effort: exit regardless of transport close errors.
    }
    process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
