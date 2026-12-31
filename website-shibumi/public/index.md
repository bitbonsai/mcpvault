# MCPVault - MCP server for Obsidian vaults

**License:** MIT | **Free**

## Connect MCP clients to your Obsidian vault

MCPVault reads, searches, and edits local vault files. Obsidian can stay closed, and frontmatter updates preserve existing formatting.

- [Installation](/install/) - Configuration examples for supported clients
- [View on GitHub](https://github.com/bitbonsai/mcpvault)

## Announcement

- The [Obsidian skill](/skill.md) routes file operations to MCPVault, app actions to Obsidian CLI, and sync tasks to Git.

## Recent Updates

- **v0.21.0 (December 2026):** Set `updateLinks: true` on `move_note` to repair unambiguous wikilinks. By default, moves only report affected notes. Use `--follow-symlinks` to read linked external notes without granting write access. Search ranks title matches higher. Frontmatter updates keep long values on one line, and comma-separated tags count separately. Search and outlines recognize notes that start with a UTF-8 byte order mark.
- **v0.20.0 (December 2026):** Added `--disable-tools` to hide and block individual MCP tools ([#319](https://github.com/bitbonsai/mcpvault/issues/319), thanks [@mvanhorn](https://github.com/mvanhorn)). `move_note` now reports affected wikilinks in `linkedFrom` without rewriting notes ([#274](https://github.com/bitbonsai/mcpvault/issues/274), thanks [@pereirapablo](https://github.com/pereirapablo)). Vault walks skip unreadable folders and honor `--exclude` ([#318](https://github.com/bitbonsai/mcpvault/issues/318), thanks [@SomSamantray](https://github.com/SomSamantray)).
- **v0.19.1 (December 2026):** All 18 tools now declare MCP annotations ([#164](https://github.com/bitbonsai/mcpvault/pull/164), thanks [@badigit](https://github.com/badigit)). Fixed Windows drive/share root vaults ([#281](https://github.com/bitbonsai/mcpvault/issues/281), thanks [@jordanbedford](https://github.com/jordanbedford)) and rejected outside absolute paths ([#311](https://github.com/bitbonsai/mcpvault/issues/311)).
- **v0.19.0 (December 2026):** Over 60% faster vault scans (2.8× faster search, 2.9× faster tags, 4.2× faster stats). Safer atomic moves, runtime validation for destructive options, physical search line numbers, and frontmatter-only tag edits. ([#275](https://github.com/bitbonsai/mcpvault/issues/275))
- **v0.18.9 (December 2026):** `list_all_tags` takes optional `limit` and `minCount` for large vaults. Obsidian links in tool results now open the note on macOS and Linux. ([#291](https://github.com/bitbonsai/mcpvault/issues/291), [#283](https://github.com/bitbonsai/mcpvault/issues/283), thanks [@bayamo](https://github.com/bayamo))
- **v0.18.8 (December 2026):** Appends and frontmatter updates no longer pad untouched lists like `tags: [a, b]`. `get_notes_info` reports missing and denied paths instead of dropping them. ([#288](https://github.com/bitbonsai/mcpvault/issues/288), [#290](https://github.com/bitbonsai/mcpvault/issues/290), thanks [@bayamo](https://github.com/bayamo))
- **v0.18.7 (December 2026):** `move_file` can no longer turn a non-note file into a note or a note into another file type. On Windows, short names like `GIT~1` and stream names can no longer reach restricted folders.
- **v0.18.6 (December 2026):** Symlinks inside the vault can no longer reach `.git`, `.obsidian` or other restricted folders. Note tools now reject files without a note extension, such as `LICENSE` or `Makefile`.
- **v0.18.5 (November 2026):** On Windows, note writes can no longer escape the vault through drive-qualified paths such as `C:/outside/note.md`. (thanks [@Szastak](https://github.com/Szastak))
- **v0.18.4 (November 2026):** Absolute note paths now work when the vault is opened through a symlink. Reads no longer fail, and writes land in the right folder. ([#284](https://github.com/bitbonsai/mcpvault/pull/284))
- **v0.18.3 (November 2026):** Note metadata now recognizes frontmatter in CRLF notes. LF behavior and note contents stay unchanged.
- **v0.18.2 (October 2026):** CRLF notes keep their tags and line endings. JavaScript frontmatter is treated as note content and never executed. ([#163](https://github.com/bitbonsai/mcpvault/pull/163), thanks [@badigit](https://github.com/badigit))
- **v0.18.1 (October 2026):** Safer note writes preserve in-vault symlinks and POSIX file modes. Updates queue per note within one server instance, and files are replaced atomically. ([#263](https://github.com/bitbonsai/mcpvault/pull/263), thanks [@ErycM](https://github.com/ErycM))
- **v0.18.0 (October 2026):** Requires Node.js 22.12.0 or later. Node 20 users should upgrade Node.js or stay on MCPVault 0.17.3. ([#261](https://github.com/bitbonsai/mcpvault/pull/261))
- **v0.17.3 (October 2026):** Updated system-trash support to `trash` 10.1.1. Exact-filename safeguards remain enabled. ([#253](https://github.com/bitbonsai/mcpvault/pull/253))
- **v0.17.2 (October 2026):** System trash now uses exact filenames. Brackets and other pattern characters no longer select neighboring notes. Dependencies refreshed. ([#258](https://github.com/bitbonsai/mcpvault/pull/258))
- **v0.17.1 (October 2026):** Hardened vault-boundary checks for symlink paths. Clearer `move_note` directory errors and protection against moves onto the same path. ([#247](https://github.com/bitbonsai/mcpvault/pull/247), thanks [@mvanhorn](https://github.com/mvanhorn))
- **v0.17.0 (October 2026):** Added repeatable `--exclude <subtree>` defaults for search and directory listings. Per-call exclusions add to those defaults, while direct reads and writes remain available. ([#235](https://github.com/bitbonsai/mcpvault/issues/235))
- **v0.16.1 (October 2026):** Updated MCP SDK and test dependencies to patched releases, and pinned system-trash support to a dependency chain without the current high-severity `braces` advisory.
- **v0.16.0 (August 2026):** Moved to **MCP v2**, the official SDK for the 2026-07-28 specification. One process accepts both protocol generations, with no material slowdown in [our benchmarks](https://mcpvault.org/benchmarks.md).
- **v0.15.0 (August 2026):** Added `--read-only` mode, which exposes read tools only and rejects all vault mutations. ([#112](https://github.com/bitbonsai/mcpvault/issues/112), thanks @vdhome-dev)
- **v0.14.1 (August 2026):** Security: dotfiles and hidden directories are now denied at any vault depth, closing an extension-filter bypass. ([#115](https://github.com/bitbonsai/mcpvault/pull/115), thanks @sadegh)
- **v0.14.0 (August 2026):** Added `get_note_outline` and `read_note_lines` for navigating and reading targeted sections of large notes without loading the full file. ([#146](https://github.com/bitbonsai/mcpvault/pull/146), thanks @kartik7704)
- **v0.12.6 (August 2026):** Refreshed the MCP SDK and development toolchain, standardized the server package on npm, and removed its stale Bun lockfile. No runtime behavior changed. ([#178](https://github.com/bitbonsai/mcpvault/pull/178))
- **v0.12.5 (July 2026):** The server now exits cleanly when stdio clients disconnect or terminate, preventing orphaned MCPVault processes. ([#159](https://github.com/bitbonsai/mcpvault/issues/159))
- **v0.12.4 (July 2026):** New `wiki_link` tool reads Obsidian wiki links, including `[[Note]]`, `[[Note|Display]]`, and path-qualified `[[folder/Note]]`, and returns the note ready for context with alternative paths when a name is ambiguous. ([#101](https://github.com/bitbonsai/mcpvault/pull/101))
- **v0.11.2 (April 2026):** `delete_note` now supports soft-delete with `trashMode`: `none` (permanent), `local` (move to `.trash/` inside vault), or `system` (OS trash). ([#91](https://github.com/bitbonsai/mcpvault/issues/91))
- **v0.11.1 (April 2026):** Frontmatter updates now use AST-aware YAML preservation. Unmodified fields keep their original formatting: plain dates stay as `YYYY-MM-DD`, quoted strings keep their quotes, and `HH:MM` values are no longer misread as sexagesimal integers. ([#75](https://github.com/bitbonsai/mcpvault/issues/75), [#76](https://github.com/bitbonsai/mcpvault/issues/76), [#77](https://github.com/bitbonsai/mcpvault/issues/77))
- **v0.11.0 (March 2026):** New `list_all_tags` tool: scan all vault notes for tags with occurrence counts. Obsidian skill now routes to CLI for active file, daily notes, backlinks, and open-in-editor. ([#80](https://github.com/bitbonsai/mcpvault/issues/80))
- **v0.10.0 (March 2026):** New `createServer()` factory for library consumers. MCPVault can now be imported and connected to any MCP transport. TypeScript declarations and all public types exported. ([#84](https://github.com/bitbonsai/mcpvault/issues/84))
- **v0.9.1 (March 2026):** Security fix: symlinks inside the vault that point outside the vault boundary are now blocked. ([#78](https://github.com/bitbonsai/mcpvault/issues/78))
- **v0.9.0 (March 2026):** Package renamed to `@bitbonsai/mcpvault` on npm at Obsidian's request. Update your config: replace `mcpvault` with `@bitbonsai/mcpvault`
- **v0.8.2 (March 2026):** Trailing-slash vault paths no longer truncate search results ([PR #48](https://github.com/bitbonsai/mcpvault/pull/48)), `get_vault_stats` now handles dotted folder names correctly ([PR #42](https://github.com/bitbonsai/mcpvault/pull/42)), note tools now support `.base` and `.canvas` ([PR #53](https://github.com/bitbonsai/mcpvault/pull/53)), string frontmatter inputs are now handled safely ([PR #47](https://github.com/bitbonsai/mcpvault/pull/47)), vault path is now optional in CLI mode (defaults to current working directory, [#50](https://github.com/bitbonsai/mcpvault/issues/50)), and dependency refreshes for the MCP SDK and Node types are merged ([PR #43](https://github.com/bitbonsai/mcpvault/pull/43), [PR #44](https://github.com/bitbonsai/mcpvault/pull/44))
- **v0.8.1:** Multi-word BM25 search relevance improvements ([PR #38](https://github.com/bitbonsai/mcpvault/pull/38)), patch_note undefined/null validation hardening ([PR #37](https://github.com/bitbonsai/mcpvault/pull/37)), new `move_file` tool for binary-safe file moves with explicit path confirmation, binary filenames now visible in directory listings ([#21](https://github.com/bitbonsai/mcpvault/issues/21))
- **v0.7.5:** Search now matches note filenames ([#30](https://github.com/bitbonsai/mcpvault/issues/30)), hidden directories filtered from listings ([#33](https://github.com/bitbonsai/mcpvault/issues/33)), OpenCode install docs ([#35](https://github.com/bitbonsai/mcpvault/issues/35))
- **v0.7.4:** New get_vault_stats tool + improved error messages with remediation suggestions
- **v0.7.3:** Bug fix for folder detection with dots in names + dependency updates ([PR #15](https://github.com/bitbonsai/mcpvault/pull/15))
- **v0.7.2:** Security hardening - TOCTOU fixes, regex injection prevention, comprehensive CI/CD ([PR #12](https://github.com/bitbonsai/mcpvault/pull/12))
- [See full changelog](https://github.com/bitbonsai/mcpvault/blob/main/CHANGELOG.md)

## Security

Use v0.18.7 or later. These advisories are fixed:

- [GHSA-2rq3-fph9-7r5q](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-2rq3-fph9-7r5q) (fixed in 0.18.7): `move_file` could rename a non-note file to a note, and on Windows, short and stream names could reach restricted folders.
- [GHSA-mh7j-5mh9-pr4f](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-mh7j-5mh9-pr4f) (fixed in 0.18.6): A symlink inside the vault could reach `.git` and `.obsidian`.
- [GHSA-6p6m-m29v-3gc6](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-6p6m-m29v-3gc6) (fixed in 0.18.6): Files without a note extension passed the note allowlist.
- [GHSA-rm42-xq32-mp8x](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-rm42-xq32-mp8x) (fixed in 0.18.5): On Windows, a drive-qualified path could write outside the vault (thanks [@Szastak](https://github.com/Szastak)).

Found a problem? Report it privately through [GitHub private vulnerability reporting](https://github.com/bitbonsai/mcpvault/security/advisories/new). See [all advisories](https://github.com/bitbonsai/mcpvault/security/advisories).

## Navigation

- [Install](/install.md) - Configuration for all supported platforms
- [Features](/features.md) - Tools, path restrictions, and access methods
- [Demo](/demo.md) - MCP tool requests and responses
- [How it works](/how-it-works.md) - Prompt-to-tool examples
- [Skill](/skill.md) - Routing between MCPVault, Obsidian CLI, and Git

## Links

- Repository: https://github.com/bitbonsai/mcpvault
- npm: https://www.npmjs.com/package/@bitbonsai/mcpvault
- Changelog: https://github.com/bitbonsai/mcpvault/blob/main/CHANGELOG.md
- Website: https://mcpvault.org
