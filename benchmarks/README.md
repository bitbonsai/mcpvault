# MCPVault benchmarks

Scripts behind https://mcpvault.org/benchmarks.

## Performance comparison (`bench-perf.mjs`)

Usage: `node benchmarks/bench-perf.mjs "<label>" <path-to-dist/server.js> <vault-path> [out.json]`

Spawns `dist/server.js <vault> --read-only` over stdio: 8 cold connect cycles, then warm per-tool iterations (`tools/list`, `get_notes_info`, `get_vault_stats`, `list_all_tags`, `search_notes`), reporting mean/median/p95/min/max in ms.

## MCP v2 compatibility benchmarks (archived)

Results archived in `docs/mcp-v2-benchmarks.md`.

Usage: `node <script> "<label>" <path-to-dist/server.js> <out.json>`

- `bench-v1-client.mjs` drives the server with the legacy client
  (`@modelcontextprotocol/sdk` 1.x). Run it from a checkout where that
  package is installed (any pre-0.16 release).
- `bench-v2-client.mjs` drives it with the MCP v2 client pinned to
  protocol 2026-07-28 (`@modelcontextprotocol/client` 2.x). Run it from
  this branch.

Both spawn `dist/server.js <vault> --read-only` over stdio: 8 cold
connect cycles, then warm per-tool iterations (50 per tool, 20 for
search_notes), reporting mean/median/p95/min/max in ms.
