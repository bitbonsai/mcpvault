# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.21.0] - 2026-12-31

### Fixed

- Rank title matches higher in `search_notes` (#330), keep long YAML values on one line during updates (#329), and split comma-separated frontmatter tags (#331). Thanks @abhiishek-sharma.
- Recognize frontmatter and first-line headings in notes with a UTF-8 byte order mark in search and outlines (#334). Thanks @kresnapandu.

### Added

- Set `updateLinks: true` on `move_note` to repair unambiguous wikilinks after moving a note (#325). Reporting remains the default.

- Opt in to external notes and folders linked from the vault with `--follow-symlinks` or `followSymlinks: true` ([#73](https://github.com/bitbonsai/mcpvault/issues/73)).

## [0.20.0] - 2026-12-22

### Added

- `--disable-tools` and the `disabledTools` server option hide individual MCP tools and reject direct calls. Both work alongside read-only mode ([#319](https://github.com/bitbonsai/mcpvault/issues/319), [#320](https://github.com/bitbonsai/mcpvault/pull/320), thanks [@mvanhorn](https://github.com/mvanhorn)).
- `move_note` reports Markdown files with wikilinks that need repair in `linkedFrom` and flags ambiguous bare references separately in `ambiguousLinksSkipped`, without rewriting other notes ([#274](https://github.com/bitbonsai/mcpvault/issues/274), [#324](https://github.com/bitbonsai/mcpvault/pull/324), thanks [@pereirapablo](https://github.com/pereirapablo) for the proposal and test cases).

### Fixed

- Vault walks in `get_vault_stats`, `list_all_tags`, and `wiki_link` now skip unreadable subdirectories (`EACCES`/`EPERM`) instead of aborting, and honor `--exclude` defaults ([#318](https://github.com/bitbonsai/mcpvault/issues/318), [#321](https://github.com/bitbonsai/mcpvault/pull/321), thanks [@SomSamantray](https://github.com/SomSamantray)).

### Changed

- Updated `@modelcontextprotocol/server` and `@modelcontextprotocol/client` to 2.6.0 and TypeScript to 7.1.2 ([#323](https://github.com/bitbonsai/mcpvault/pull/323)).

## [0.19.1] - 2026-12-14

### Added

- All 18 MCP tools now declare standard MCP annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`) so clients can distinguish read-only tools from mutating tools ([#164](https://github.com/bitbonsai/mcpvault/pull/164), thanks [@badigit](https://github.com/badigit)).

### Fixed

- Vaults at a Windows drive root (`Z:\`) or share root (`\\host\share`) now work cleanly in `patch_note`, `update_frontmatter`, and `search_notes` ([#281](https://github.com/bitbonsai/mcpvault/issues/281), [#314](https://github.com/bitbonsai/mcpvault/pull/314), thanks [@jordanbedford](https://github.com/jordanbedford)).
- Absolute paths outside the vault (such as `/tmp/outside/note.md`) are now rejected with `Path traversal not allowed` instead of writing a nested folder inside the vault; `write_note` and `update_frontmatter` report the normalized vault-relative path ([#311](https://github.com/bitbonsai/mcpvault/issues/311), [#315](https://github.com/bitbonsai/mcpvault/pull/315)).

## [0.19.0] - 2026-12-12

### Changed

- Over 60% faster vault scans with no index or background process: `search_notes` is 2.8× faster, `list_all_tags` is 2.9× faster, `get_vault_stats` is 4.2× faster, and `get_notes_info` is 2.0× faster (reads only the first 16 bytes instead of full notes).
- Removed 10 redundant default regex globs in `PathFilter` (already enforced by segment checks) and pruned restricted/excluded/out-of-prefix directories before recursing in `search_notes`.
- Updated MCP SDK packages to 2.5.0 and refreshed website Hono/Zod dependencies.

### Fixed

- `move_file` now rejects same-path moves without deleting the source, no longer unlinks the destination before replacing on `overwrite: true`, and uses atomic exclusive moves (`link` + `unlink` with `COPYFILE_EXCL` fallback) when `overwrite: false`.
- `move_note` now preserves POSIX file permissions.
- Destructive tool arguments (`trashMode`, `mode`, `operation`, and boolean flags like `overwrite`, `replaceAll`, `merge`) are validated at runtime so invalid values never fall through to deletion or overwrite.
- `delete_note` local trash verifies containment inside `.trash` and preserves non-`.md` note extensions on collision.
- `search_notes` now returns physical 1-indexed line numbers matching `read_note_lines` and handles CRLF frontmatter delimiters.
- `manage_tags` `add`/`remove` now mutate only frontmatter tags instead of copying inline `#tags` into YAML; `list_all_tags` now reads scalar YAML tags and shares inline tag extraction ([#275](https://github.com/bitbonsai/mcpvault/issues/275)).
- `write_note` append/prepend without frontmatter changes now preserve empty YAML blocks, `---json` headers, and UTF-8 BOMs byte-for-byte.
- `wiki_link` now resolves notes inside dotted folders (such as `2026.12/Diary.md`).
- `list_directory` now enforces `--exclude` consistently for absolute vault paths.
- Fixed `npm start` (`server.ts` package lookup), `npm run website`, and removed redundant `prepack` install.

## [0.18.9] - 2026-12-01

### Added

- `list_all_tags` takes two optional parameters for large vaults: `minCount` drops tags used fewer times than the given number, and `limit` returns only the N most frequent tags. `minCount` applies first. Each must be a positive integer. Without them the output is unchanged ([#291](https://github.com/bitbonsai/mcpvault/issues/291), thanks [@bayamo](https://github.com/bayamo))

### Fixed

- `obsidianUri` links now use `obsidian://open?path=` with the encoded absolute path. The old `obsidian:///` form produced four slashes for normal macOS and Linux vaults and broke for vaults at a drive or filesystem root ([#283](https://github.com/bitbonsai/mcpvault/issues/283), thanks [@bayamo](https://github.com/bayamo))

## [0.18.8] - 2026-12-01

### Fixed

- Untouched flow-style lists in frontmatter, such as `tags: [a, b]`, are no longer rewritten as `tags: [ a, b ]` by `write_note` append or prepend or by `update_frontmatter`. Appending or prepending without frontmatter changes leaves the frontmatter as it was ([#288](https://github.com/bitbonsai/mcpvault/issues/288), thanks [@bayamo](https://github.com/bayamo))
- `get_notes_info` now returns a `{ path, error }` entry for each missing or access-denied path instead of dropping it, so callers can tell a failed path from one they never asked for. Entries for notes that exist are unchanged ([#290](https://github.com/bitbonsai/mcpvault/issues/290), thanks [@bayamo](https://github.com/bayamo))

## [0.18.7] - 2026-12-01

### Security
- `move_file` rejects moves between a note and a non-note path, so a file such as `LICENSE` can no longer be renamed to `.md` and read, and a note can no longer become `run.sh`. Moves within one class still work.
- Paths resolve to their on-disk names before the deny-list runs. On Windows, 8.3 short names such as `GIT~1` no longer reach `.git`, and on macOS, case-folding variants such as `node_moduleſ` no longer reach `node_modules`. Path segments containing a colon, including NTFS stream names, are rejected.

## [0.18.6] - 2026-12-01

### Security
- Symlinks inside the vault can no longer reach `.git`, `.obsidian` or other restricted folders. Reads, listings, deletes and moves now check where a link points, and `list_directory` hides links into restricted folders.
- Note tools now reject files without a note extension, such as `LICENSE` or `Makefile`, and a note symlink must point to a note. Folders and `move_file` work as before.

### Dependencies
- Updated `cross-spawn` to 7.1.2 for GHSA-ghv9-86vm-4v8m. It is reached only through system-trash support on Linux, which does not spawn batch files.

## [0.18.5] - 2026-11-29

### Security
- On Windows, note writes can no longer escape the vault through drive-qualified paths such as `C:/outside/note.md`. These paths, and any path that resolves to another drive, are now rejected (thanks [@Szastak](https://github.com/Szastak)).

## [0.18.4] - 2026-11-14

### Fixed
- Absolute paths now resolve when the vault path is, or sits under, a symlink. Before, a path built from the symlinked vault path was treated as relative: reads failed with `File not found`, and `write_note` created the file under a nested copy of the absolute path inside the vault.

## [0.18.3] - 2026-11-01

### Fixed
- `get_notes_info` now recognizes YAML frontmatter in CRLF notes, including empty frontmatter blocks, matching its LF behavior. Note contents stay unchanged.

## [0.18.2] - 2026-10-31

### Security
- Disabled gray-matter's executable JavaScript frontmatter engine, including `js` aliases and case variants. These blocks remain unchanged as note content; safe JSON frontmatter still parses.

### Fixed
- CRLF notes keep their tags and line endings during frontmatter updates, tag changes, and append/prepend writes. YAML is normalized before its first parse, including flow-style tags, and notes with empty or missing frontmatter use CRLF-aware serialization ([#163](https://github.com/bitbonsai/mcpvault/pull/163), thanks [@badigit](https://github.com/badigit)).

## [0.18.1] - 2026-10-31

### Fixed
- In-place note writes now use atomic replacement and serialize read-modify-write operations per resolved target within one service instance. In-vault symlinks and existing POSIX file modes are preserved; failed writes leave the original note intact. Implemented in [#263](https://github.com/bitbonsai/mcpvault/pull/263), building on [#174](https://github.com/bitbonsai/mcpvault/pull/174), thanks [@ErycM](https://github.com/ErycM).
- Append and prepend writes now stop on read errors instead of treating an unreadable note as a missing file.

## [0.18.0] - 2026-10-31

### Changed
- **Breaking:** Raised the minimum supported Node.js version to 22.12.0 and removed Node 20 from CI ([#261](https://github.com/bitbonsai/mcpvault/pull/261)). Node 20 users should upgrade Node.js before installing 0.18.0, or stay on MCPVault 0.17.3.

## [0.17.3] - 2026-10-30

### Changed
- Updated system-trash support from `trash` 9.0.0 to 10.1.1, including upstream WSL support and trash-path fixes ([#253](https://github.com/bitbonsai/mcpvault/pull/253)). Literal-filename safeguards from 0.17.2 remain enabled; MCPVault's API and Node.js 20 minimum are unchanged.

## [0.17.2] - 2026-10-30

### Security
- `delete_note` with `trashMode: "system"` now treats the confirmed path as a literal filename. Brackets and other pattern characters in note or vault names no longer select unconfirmed neighboring files for trash ([#258](https://github.com/bitbonsai/mcpvault/pull/258)).

### Changed
- Refreshed locked dependencies, including Zod 4.6.7, MCP SDK 2.4.0, and YAML 2.9.1 ([#256](https://github.com/bitbonsai/mcpvault/pull/256), [#257](https://github.com/bitbonsai/mcpvault/pull/257)). System-trash support remains on `trash` 9.0.0.

## [0.17.1] - 2026-10-23

### Security
- Hardened vault-boundary checks for symlink paths, including missing destination folders. Unresolved symlinks now fail closed; working in-vault symlinks remain supported.

### Fixed
- `move_note` now reports whether the source or target is a directory, preserves the source on failure, and rejects moves onto the same resolved path ([#247](https://github.com/bitbonsai/mcpvault/pull/247), thanks [@mvanhorn](https://github.com/mvanhorn)).

## [0.17.0] - 2026-10-22

### Added
- Added repeatable `--exclude <subtree>` and `--exclude=<subtree>` CLI options for persistent vault-relative exclusions from `search_notes` and `list_directory` ([#235](https://github.com/bitbonsai/mcpvault/issues/235), [#249](https://github.com/bitbonsai/mcpvault/pull/249)).
- Per-call `search_notes.excludePaths` values add to configured defaults. Direct read and write tools remain available for excluded paths.

## [0.16.1] - 2026-10-22

### Security
- Raised the MCP client and server minimum to 2.3.1, picking up fixes for credential forwarding, cross-session message delivery, request validation, and bearer-token audience checks.
- Refreshed Vitest, Vite, and `source-map-js` to patched releases.
- Pinned system-trash support to `trash` 9.0.0 because the current 10.x dependency chain installs vulnerable `braces`, which has no patched release. The existing system-trash API and regression test remain unchanged.

## [0.16.0] - 2026-08-17

### Changed
- Migrated to the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server` 2.0.0, spec 2026-07-28).
- The stdio server is now dual-era: legacy and 2026-07-28 clients are served from the same process, selected per connection. No latency change for existing clients (see https://mcpvault.org/benchmarks).

### Added
- Protocol matrix tests covering both protocol eras.
- `benchmarks/` scripts comparing MCP v1 and MCP v2 latency.

## [0.15.0] - 2026-08-09

### Added
- New `--read-only` CLI mode exposes only the 11 non-mutating tools and rejects direct calls to all vault mutations. Supports bare, spaced boolean, and `--read-only=true|false` forms for MCP client configuration compatibility ([#112](https://github.com/bitbonsai/mcpvault/issues/112), [#113](https://github.com/bitbonsai/mcpvault/pull/113), thanks @vdhome-dev)

## [0.14.1] - 2026-08-08

### Security
- Dotfiles and hidden directories are now denied at any vault depth, closing an extension-filter bypass that allowed paths such as `.env`, `.bashrc`, and `.hidden.md` through note tools ([#115](https://github.com/bitbonsai/mcpvault/pull/115), thanks @sadegh)

## [0.14.0] - 2026-08-08

### Added
- New `get_note_outline` tool returns headings with levels and line numbers without loading a full note, and ignores headings inside YAML frontmatter and CommonMark fenced code blocks ([#146](https://github.com/bitbonsai/mcpvault/pull/146), thanks @kartik7704)
- New `read_note_lines` tool reads an inclusive line range for targeted access to large notes while enforcing the same path security boundaries as `read_note` ([#146](https://github.com/bitbonsai/mcpvault/pull/146), thanks @kartik7704)

## [0.12.6] - 2026-08-06

### Changed
- Refreshed the MCP SDK, YAML parser, and development toolchain dependencies; standardized the server package on npm and removed the stale root Bun lockfile ([#178](https://github.com/bitbonsai/mcpvault/pull/178))

## [0.12.5] - 2026-07-30

### Fixed
- The stdio server now exits cleanly when its client disconnects or sends `SIGTERM`/`SIGINT`, preventing orphaned MCPVault processes ([#159](https://github.com/bitbonsai/mcpvault/issues/159))

## [0.12.4] - 2026-07-23

### Fixed
- `wiki_link` now resolves path-qualified links like `[[folder/Note]]` (which Obsidian produces when a basename is ambiguous) by matching the full vault-relative path instead of only the basename

## [0.12.3] - 2026-07-23

### Added
- New `wiki_link` tool reads Obsidian wiki links: `[[Document Name]]`, `[[Document Name|Display Text]]`, table-authored escapes like `[[Document Name\|Display]]`, and `#fragment` suffixes. Returns the note content plus `structuredContent` with the resolved path and any alternative matches ([#101](https://github.com/bitbonsai/mcpvault/pull/101), thanks @renoirb)

### Changed
- `.trash/` (Obsidian's local trash) is now excluded from all tools via the default path filter ([#101](https://github.com/bitbonsai/mcpvault/pull/101))

## [0.12.2] - 2026-07-23

### Fixed
- `patch_note` no longer corrupts insertions containing `$` replacement patterns (`$'`, `$&`, `` $` ``, `$$`); `newString` is now inserted literally ([#149](https://github.com/bitbonsai/mcpvault/issues/149), [#153](https://github.com/bitbonsai/mcpvault/pull/153))
- Paths that accidentally include the vault prefix (absolute or `~/`-style) are now normalized to vault-relative before resolution ([#122](https://github.com/bitbonsai/mcpvault/issues/122), [#151](https://github.com/bitbonsai/mcpvault/pull/151), thanks @grushikhin)

### Security
- Cleared npm audit high-severity findings via lockfile-only dependency updates; CI audit gate green again ([#154](https://github.com/bitbonsai/mcpvault/pull/154))

### Changed
- Dependency updates: `@types/node`, `tsx`, `vitest` minors ([#150](https://github.com/bitbonsai/mcpvault/pull/150)); `actions/setup-node` 7 ([#152](https://github.com/bitbonsai/mcpvault/pull/152))

## [0.12.1] - 2026-06-23

### Security
- Frontmatter parsing no longer uses `js-yaml` 3.x (pinned by `gray-matter`, affected by the CVE-2023-44270 quadratic-complexity DoS); gray-matter's engine is overridden with the `yaml` package already used elsewhere. YAML 1.2 semantics: dates stay strings, single-letter keys like `y`/`n` stay strings

## [0.12.0] - 2026-06-18

### Added
- `search_notes` now accepts optional `pathPrefix` (restrict the search to a vault subtree) and `excludePaths` (skip given subtrees). Filtering runs before file I/O, so excluded files are not read or scored and the result limit is no longer diluted by unwanted directories ([#126](https://github.com/bitbonsai/mcpvault/issues/126))

## [0.11.5] - 2026-06-18

### Security
- Deny restricted directories (`.git`, `.obsidian`, `node_modules`) at any depth, not just the vault root. Nested copies were traversable, exposing nested `.git/config` / `.obsidian` contents and polluting the tag index with nested `node_modules` ([#128](https://github.com/bitbonsai/mcpvault/issues/128), [GHSA-9c83-rr99-vfwj](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-9c83-rr99-vfwj))

### Fixed
- `write_note` / `update_frontmatter` no longer misreport unrelated errors as "No space left on device": write errors are now classified by Node error code, not message substring ([#109](https://github.com/bitbonsai/mcpvault/issues/109))

### Changed
- Dependency updates: `yaml` 2.9.0, `typescript` 6.0.3, dev tooling ([#135](https://github.com/bitbonsai/mcpvault/pull/135))

## [0.11.4] - 2026-06-17

### Security
- Match the restricted-directory deny-list case-insensitively and canonicalize trailing dots/spaces per path segment. On case-insensitive filesystems (macOS, Windows), variants like `.Git/config`, `.GIT/config`, or `.git./config` bypassed the `.git`/`.obsidian` restriction ([GHSA-j99q-93c9-h869](https://github.com/bitbonsai/mcpvault/security/advisories/GHSA-j99q-93c9-h869))

### Changed
- `npm audit fix`: resolved transitive advisories; CI audit gate set to `high`

## [0.11.3] - 2026-06-17

### Fixed
- `read_note` / `write_note` (and `patch_note` / `delete_note` / `move_file`) no longer throw an unguarded `TypeError` when `path` is missing; they return a clear "path is required" error ([#107](https://github.com/bitbonsai/mcpvault/issues/107))

### Note
- First npm release since 0.11.0; also delivers the 0.11.1 and 0.11.2 changes below (AST-aware frontmatter preservation, `delete_note` `trashMode`), which were not separately published.

## [0.11.2] - 2026-04-16

### Added
- `delete_note` now supports soft-delete via `trashMode` parameter ([#91](https://github.com/bitbonsai/mcpvault/issues/91))
  - `none` (default): permanent delete (previous behavior)
  - `local`: move file to `.trash/` inside the vault, preserving relative folder structure
  - `system`: move file to OS trash/recycle bin via the `trash` package

## [0.11.1] - 2026-04-16

### Fixed
- Frontmatter updates now use AST-aware YAML preservation. Unmodified fields keep their original formatting, fixing:
  - `YYYY-MM-DD` dates being rewritten as full ISO timestamps ([#77](https://github.com/bitbonsai/mcpvault/issues/77))
  - `HH:MM` values being parsed as YAML 1.1 sexagesimal integers ([#75](https://github.com/bitbonsai/mcpvault/issues/75))
  - Quoted strings losing their quote style ([#76](https://github.com/bitbonsai/mcpvault/issues/76))

### Changed
- `update_frontmatter`, `manage_tags`, and `write_note` (append/prepend modes) now preserve raw YAML for unmodified fields via `yaml.parseDocument`

## [0.11.0] - 2026-03-22

### Added
- New `list_all_tags` tool: scans all vault notes for frontmatter tags and inline `#hashtags`, returns deduplicated list sorted by frequency ([#80](https://github.com/bitbonsai/mcpvault/issues/80))
- Obsidian CLI integration in the skill: preflight checks, command patterns for active file, daily notes, backlinks, and open-in-editor

## [0.10.0] - 2026-03-20

### Added
- New `createServer(vaultPath, options?)` factory function for library consumers ([#84](https://github.com/bitbonsai/mcpvault/issues/84))
- `src/index.ts` barrel exports for all public APIs and types
- TypeScript declaration files (`.d.ts`) included in published package
- `exports`, `types` fields in `package.json` for proper ESM library consumption

### Changed
- `server.ts` slimmed to ~60-line CLI entry point, all logic moved to `src/createServer.ts`
- Test files excluded from `dist/` output
- Minimum Node version bumped to 20 (Node 18 EOL)

## [0.9.1] - 2026-03-20

### Fixed
- Symlinks inside the vault that resolve outside the vault boundary are now blocked, closing a path traversal bypass ([#78](https://github.com/bitbonsai/mcpvault/issues/78))
- Circular symlinks (ELOOP) and permission-denied symlink targets (EACCES) return clear error messages
- `list_directory` now includes symlinked files and directories when the target resolves within the vault (previously all symlinks were silently skipped)

### Changed
- Vault root path is now resolved through symlinks at startup for consistent boundary checks
- Dropped Node 18 from CI test matrix (EOL since April 2025, vitest 4.1 requires Node 20+)

## [0.9.0] - 2026-03-12

### Changed
- Package renamed to `@bitbonsai/mcpvault` on npm at Obsidian's request — update your config by replacing `mcpvault` with `@bitbonsai/mcpvault`

## [0.8.2] - 2026-03-08

### Added
- Support for Obsidian first-party note formats: `.base` and `.canvas`
- Optional CLI startup without vault path argument (defaults to current working directory)

### Changed
- Website install/docs refreshed with optional CWD mode guidance and updated release notes
- Website UX polish: collapsible install helpers, improved update callout behavior, and icon consistency

### Fixed
- `write_note` and `update_frontmatter` now safely handle frontmatter values passed as JSON strings
- npm publish metadata cleanup for binary mapping and repository URL consistency

## [0.8.1] - 2026-02-27

### Added
- New `move_file` tool for binary-safe file moves with explicit path confirmation

### Changed
- Search relevance improvements for multi-word BM25 ranking
- Better support for non-note filenames in directory listing visibility

### Fixed
- `patch_note` undefined/null validation hardening

## [0.7.5] - 2026-02-16

### Changed
- Search now matches note filenames in addition to content
- Hidden directories are filtered from listings
- OpenCode install docs and setup guidance updated

## [0.7.4] - 2026-01-24

### Added
- `get_vault_stats` tool for vault-wide stats and recent file metadata

### Changed
- Improved error messages with actionable remediation suggestions

## [0.7.3] - 2025-12-21

### Fixed
- Folder detection bug for directories containing dots in names

## [0.7.2] - 2025-12-08

### Fixed
- Security hardening improvements including TOCTOU protections and regex injection prevention

### Changed
- CI/CD coverage improvements for reliability and release safety

## [0.6.3] - 2025-10-10

### Added
- **Token optimization**: New `prettyPrint` parameter for all JSON responses (default: false)
  - Applies to: `read_note`, `search_notes`, `list_directory`, `read_multiple_notes`, `get_notes_info`, `get_frontmatter`
  - Reduces token usage by ~30-40% when disabled

### Changed
- **Response optimization**: Removed redundant fields from responses to reduce token count
  - `read_note`: Removed redundant `path` field, shortened `frontmatter` to `fm`
  - `list_directory`: Shortened `directories` to `dirs`, removed redundant `path` field
  - `search_notes`: Removed redundant `query` and `resultCount` wrapper
  - `read_multiple_notes`: Shortened fields to `ok`/`err`, removed redundant summary
  - `get_notes_info`: Returns array directly without wrapper
  - `get_frontmatter`: Returns frontmatter directly without wrapper
- **Search results**: Minified field names for 40-60% token reduction
  - `path` → `p`
  - `title` → `t`
  - `excerpt` → `ex`
  - `matchCount` → `mc`
  - `lineNumber` → `ln`
- **Search excerpt**: Reduced context from 50 to 21 characters before/after match
- **JSON formatting**: Default to compact (no pretty-printing) to save tokens

### Performance
- **Overall token reduction**: 40-60% fewer tokens in typical responses
- **Search operations**: Significantly faster with smaller excerpts and minified fields
- **API responses**: More efficient for high-volume operations

## [0.6.1] - 2025-10-09

### Added
- **Comprehensive patch_note testing**: Added 16 tests covering all edge cases
  - Single and multiple occurrence handling
  - Empty string validation
  - Special character handling (regex chars treated literally)
  - Whitespace preservation (tabs and spaces)
  - Case sensitivity verification
  - Performance testing (100+ replacements)
  - Path handling with spaces
- **Test reorganization**: Moved tests from `tests/` to `src/` for better co-location
  - Merged filesystem, patch, and integration tests into single file
  - All 38 tests passing

### Fixed
- **patch_note validation**: Added validation for empty `oldString` and `newString` parameters
- **Error messages**: Improved error messages for empty string parameters

### Changed
- **Test structure**: Reorganized test files to be co-located with source files
  - `src/filesystem.test.ts` (30 tests)
  - `src/frontmatter.test.ts` (8 tests)

## [0.6.0] - 2025-10-08

### Added
- **patch_note tool**: Efficient partial note updates by replacing specific strings
  - Replace single or multiple occurrences
  - Multiline string support
  - Safety checks for multiple matches
  - Preserves frontmatter
  - More efficient than rewriting entire files

## [0.5.4] - 2025-09-23

### Fixed
- **YAML frontmatter operations**: Fixed critical "yaml.dump is not a function" errors in `write_note`, `update_frontmatter`, and `manage_tags` tools
- **Dependency cleanup**: Removed js-yaml dependency entirely, now using gray-matter for all YAML operations
- **list_directory**: Fixed handling of "." path to properly return root directory contents including both files and directories

### Added
- **Comprehensive test suite**: Added 22 integration tests covering all frontmatter operations
- **Test coverage**: Added tests for write_note with frontmatter, append/prepend modes, update operations, and tag management
- **Error validation**: Added edge case testing for tag management and frontmatter validation

### Changed
- **YAML handling**: Migrated all YAML serialization to use gray-matter consistently
- **Validation**: Updated frontmatter validation to use `matter.stringify()` instead of `yaml.dump()`
- **Package.json**: Updated main field to point to correct compiled output

## [0.5.1] - 2025-09-23

### Fixed
- **Package configuration**: Fixed package.json main field to point to `dist/server.js`
- **Executable permissions**: Fixed executable permissions for compiled JavaScript output
- **Usage message**: Fixed usage message in compiled JavaScript to show correct npm command
- **Claude Desktop compatibility**: Fixed "env: bun: No such file or directory" error

### Added
- **TypeScript compilation**: Added proper TypeScript build process for npm distribution
- **Distribution files**: Added compiled JavaScript files to dist/ directory

## [0.5.0] - 2025-09-23

### Changed
- **🚨 BREAKING**: Complete migration from Bun to npm/Node.js runtime
- **Runtime**: Replaced all Bun APIs with Node.js equivalents
- **Package manager**: Converted from Bun to npm package management
- **Build system**: Added TypeScript compilation for distribution

### Added
- **Node.js compatibility**: Full Node.js runtime support (v18.0.0+)
- **npm distribution**: Published as npm package `mcpvault`
- **TypeScript tooling**: Added tsx for development and tsc for building
- **Vitest testing**: Replaced Bun test with Vitest test runner

### Removed
- **Bun dependencies**: Removed all Bun-specific APIs and runtime dependencies
- **Bun.file(), Bun.write()**: Replaced with Node.js fs functions
- **Bun.Glob()**: Replaced with recursive directory scanning

## [0.3.0] - 2025-09-23

### Added
- **Write modes**: Added `append`, `prepend`, and `overwrite` modes for flexible content editing
- **Tag management**: Complete tag management system with add, remove, and list operations
- **get_frontmatter**: New tool for metadata-only extraction without reading full content
- **Path trimming**: Automatic whitespace handling in path inputs
- **API documentation**: Complete documentation for all 11 MCP methods
- **Quick Start guide**: 5-minute setup guide for immediate use
- **Multi-platform support**: Claude Desktop, Claude Code, ChatGPT Desktop, IntelliJ IDEA support

### Changed
- **Package scope**: Migrated to scoped npm package `mcpvault`
- **Documentation**: Made README AI-agnostic with comprehensive examples
- **Version consistency**: Synchronized version across all files

### Fixed
- **API documentation**: Added missing docs for search_notes, move_note, read_multiple_notes, update_frontmatter, get_notes_info
- **MCP inspector**: Fixed command syntax for testing

## [0.2.x] - 2025-09-21/22

### Added
- **delete_note**: Safe deletion with confirmation requirement
- **Path security**: Enhanced path validation and traversal protection
- **Error handling**: Improved error messages and validation

### Changed
- **Project name**: Renamed from mcp-fs-obsidian to mcpvault
- **Bun optimization**: Pure Bun implementation with native APIs
- **Documentation**: Significantly improved README with examples

### Fixed
- **Command usage**: Fixed README to use bunx for end users
- **File filtering**: Added .tmp files to gitignore

## [0.1.0] - 2025-09-21

### Added
- **Initial release**: Basic MCP server for Obsidian vault access
- **Core tools**: read_note, write_note, list_directory, search_notes
- **Security**: Path filtering and vault boundary protection
- **Frontmatter**: YAML frontmatter parsing and validation
- **MCP protocol**: Model Context Protocol server implementation

### Features
- Obsidian vault integration
- Safe file operations
- Frontmatter handling
- Directory listing
- Content search

---

## Migration Notes

### From Bun to Node.js (v0.5.0)
If you were using the Bun version, update your configuration:

**Old (Bun):**
```json
{
  "command": "bunx",
  "args": ["mcpvault", "/path/to/vault"]
}
```

**New (Node.js):**
```json
{
  "command": "npx",
  "args": ["@bitbonsai/mcpvault@latest", "/path/to/vault"]
}
```

### Package Name Change (v0.3.0)
The package was renamed and moved to a scoped package for better npm distribution.

## Security Updates

All versions include security measures:
- Path traversal protection
- File type filtering
- YAML validation
- Vault boundary enforcement

## Support

- **Node.js**: v18.0.0 or later required
- **MCP Clients**: Claude Desktop, Claude Code, ChatGPT Desktop, IntelliJ IDEA 2025.1+
- **File Types**: .md, .markdown, .txt, .base, .canvas files supported
