# Performance benchmarks

Before-and-after stdio benchmarks comparing v0.18.9 with v0.19.0 on a 2,001-note vault. No index, no cache, no daemon.

## Results

Measured 2026-12-12 on Linux, Node 26.15.0, against one vault with 2,000 notes across 50 folders plus one 200 KB note. Both builds ran read-only over stdio.

| metric | v0.18.9 (before) | v0.19.0 (after) | Change |
|---|---|---|---|
| cold start (n=8) | 130.9 ms (p95 135.49) | 129.9 ms (p95 138.44) | flat |
| tools/list (n=50) | 0.36 ms (p95 1.34) | 0.39 ms (p95 1.29) | flat |
| get_notes_info (n=50) | 0.88 ms (p95 1.06) | 0.43 ms (p95 0.71) | 2.0× faster |
| get_vault_stats (n=30) | 46.88 ms (p95 49.57) | 11.25 ms (p95 13.73) | 4.2× faster |
| list_all_tags (n=20) | 89.06 ms (p95 106.42) | 30.64 ms (p95 36.54) | 2.9× faster |
| search_notes (n=20) | 43.88 ms (p95 46.52) | 15.73 ms (p95 33.23) | 2.8× faster |

## What changed

- Deleted 10 default regex globs in `PathFilter` that duplicated segment checks.
- Pruned restricted, excluded, and out-of-prefix directories before recursing in `search_notes`.
- Batched directory reads and `stat()` calls (32 concurrent) in search, tag scans, and vault stats.
- Skipped YAML parsing in `list_all_tags` when a note has no frontmatter header.
- Read only the first 16 bytes in `get_notes_info` instead of loading full notes.

## Method

Each build spawns `mcpvault <vault> --read-only` over stdio. Cold start is the median of 8 connect cycles. Per-request numbers are medians on a warm connection after one warmup call (50 runs for fast tools, 30 for stats, 20 for tags and search).

Run [`benchmarks/bench-perf.mjs`](https://github.com/bitbonsai/mcpvault/blob/main/benchmarks/bench-perf.mjs) on your own vault to reproduce.

The MCP v2 compatibility benchmarks are archived in [`docs/mcp-v2-benchmarks.md`](https://github.com/bitbonsai/mcpvault/blob/main/docs/mcp-v2-benchmarks.md).
