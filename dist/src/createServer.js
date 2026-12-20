import { Server } from "@modelcontextprotocol/server";
import { FileSystemService } from "./filesystem.js";
import { FrontmatterHandler, parseFrontmatter } from "./frontmatter.js";
import { PathFilter } from "./pathfilter.js";
import { SearchService } from "./search.js";
import { handleWikiLinkTool } from "./wikilink/index.js";
import { posix, resolve } from "path";
const MUTATING_TOOLS = new Set([
    "write_note",
    "patch_note",
    "delete_note",
    "move_note",
    "move_file",
    "update_frontmatter",
    "manage_tags",
]);
function normalizeSubtree(path) {
    let relativePath = path.trim().replace(/\\/g, "/");
    while (relativePath.startsWith("/"))
        relativePath = relativePath.slice(1);
    const normalizedPath = posix.normalize(relativePath);
    if (normalizedPath === ".")
        return "";
    return normalizedPath.endsWith("/") ? normalizedPath.slice(0, -1) : normalizedPath;
}
function mergeExcludePaths(defaults, requested) {
    const provided = Array.isArray(requested) ? requested : [];
    return [...new Set([...defaults, ...provided]
            .filter((path) => typeof path === "string")
            .map(normalizeSubtree)
            .filter(Boolean))];
}
function isExcluded(path, excludePaths) {
    const normalizedPath = normalizeSubtree(path);
    return excludePaths.some((excluded) => normalizedPath === excluded || normalizedPath.startsWith(`${excluded}/`));
}
function optionalPositiveInteger(value, name) {
    if (value === undefined || value === null)
        return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
        throw new Error(`${name} must be a positive integer`);
    }
    return value;
}
function optionalBoolean(value, name) {
    if (value === undefined || value === null)
        return undefined;
    if (typeof value !== "boolean") {
        throw new Error(`${name} must be a boolean`);
    }
    return value;
}
export function createServer(vaultPath, options = {}) {
    const { name = "mcpvault", version = "0.0.0", pathFilter = new PathFilter(), frontmatterHandler = new FrontmatterHandler(), readOnly = false, excludePaths = [], } = options;
    const defaultExcludePaths = mergeExcludePaths([], excludePaths);
    const resolvedVaultPath = resolve(vaultPath);
    const fileSystem = new FileSystemService(resolvedVaultPath, pathFilter, frontmatterHandler);
    const searchService = new SearchService(resolvedVaultPath, pathFilter);
    const server = new Server({ name, version }, {
        capabilities: { tools: {} },
    });
    server.setRequestHandler("tools/list", async () => {
        const tools = [
            {
                name: "read_note",
                description: "Read a note from the Obsidian vault",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["path"]
                }
            },
            {
                name: "write_note",
                description: "Write a note to the Obsidian vault",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        content: { type: "string", description: "Content of the note" },
                        frontmatter: { type: "object", description: "Frontmatter object (optional)" },
                        mode: { type: "string", enum: ["overwrite", "append", "prepend"], description: "Write mode: 'overwrite' (default), 'append', or 'prepend'", default: "overwrite" }
                    },
                    required: ["path", "content"]
                }
            },
            {
                name: "patch_note",
                description: "Efficiently update part of a note by replacing a specific string. This is more efficient than rewriting the entire note for small changes.",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        oldString: { type: "string", description: "The exact string to replace. Must match exactly including whitespace and line breaks." },
                        newString: { type: "string", description: "The new string to insert in place of oldString" },
                        replaceAll: { type: "boolean", description: "If true, replace all occurrences. If false (default), the operation will fail if multiple matches are found to prevent unintended replacements.", default: false }
                    },
                    required: ["path", "oldString", "newString"]
                }
            },
            {
                name: "list_directory",
                description: "List files and directories in the vault (includes non-note filenames, while read/write tools remain note-only)",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path relative to vault root (default: '/')", default: "/" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    }
                }
            },
            {
                name: "delete_note",
                description: "Delete a note from the Obsidian vault (requires confirmation). Supports permanent delete, vault trash, or system trash.",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        confirmPath: { type: "string", description: "Confirmation: must exactly match the path parameter to proceed with deletion" },
                        trashMode: { type: "string", enum: ["none", "local", "system"], description: "Deletion mode: 'none' = permanent delete (default), 'local' = move to .trash inside vault, 'system' = move to OS trash", default: "none" }
                    },
                    required: ["path", "confirmPath"]
                }
            },
            {
                name: "search_notes",
                description: "Search for notes in the vault by content or frontmatter",
                inputSchema: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "Search query text" },
                        limit: { type: "number", description: "Maximum number of results (default: 5, max: 20)", default: 5 },
                        searchContent: { type: "boolean", description: "Search in note content (default: true)", default: true },
                        searchFrontmatter: { type: "boolean", description: "Search in frontmatter (default: false)", default: false },
                        caseSensitive: { type: "boolean", description: "Case sensitive search (default: false)", default: false },
                        pathPrefix: { type: "string", description: "Restrict the search to a vault subtree, e.g. \"Projects/2026\" (directory prefix)" },
                        excludePaths: { type: "array", items: { type: "string" }, description: "Skip files under these subtrees, e.g. [\"Archive\", \"meta\"] (directory prefixes)" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["query"]
                }
            },
            {
                name: "move_note",
                description: "Move or rename a note in the vault",
                inputSchema: {
                    type: "object",
                    properties: {
                        oldPath: { type: "string", description: "Current path of the note" },
                        newPath: { type: "string", description: "New path for the note" },
                        overwrite: { type: "boolean", description: "Allow overwriting existing file (default: false)", default: false }
                    },
                    required: ["oldPath", "newPath"]
                }
            },
            {
                name: "move_file",
                description: "Move or rename any file in the vault (binary-safe, file-only, requires confirmation)",
                inputSchema: {
                    type: "object",
                    properties: {
                        oldPath: { type: "string", description: "Current path of the file" },
                        newPath: { type: "string", description: "New path for the file" },
                        confirmOldPath: { type: "string", description: "Confirmation: must exactly match oldPath" },
                        confirmNewPath: { type: "string", description: "Confirmation: must exactly match newPath" },
                        overwrite: { type: "boolean", description: "Allow overwriting existing file (default: false)", default: false }
                    },
                    required: ["oldPath", "newPath", "confirmOldPath", "confirmNewPath"]
                }
            },
            {
                name: "read_multiple_notes",
                description: "Read multiple notes in a batch (max 10 files)",
                inputSchema: {
                    type: "object",
                    properties: {
                        paths: { type: "array", items: { type: "string" }, description: "Array of note paths to read", maxItems: 10 },
                        includeContent: { type: "boolean", description: "Include note content (default: true)", default: true },
                        includeFrontmatter: { type: "boolean", description: "Include frontmatter (default: true)", default: true },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["paths"]
                }
            },
            {
                name: "update_frontmatter",
                description: "Update frontmatter of a note without changing content",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note" },
                        frontmatter: { type: "object", description: "Frontmatter object to update" },
                        merge: { type: "boolean", description: "Merge with existing frontmatter (default: true)", default: true }
                    },
                    required: ["path", "frontmatter"]
                }
            },
            {
                name: "get_notes_info",
                description: "Get metadata for notes without reading full content. Returns one entry per requested path; a path that is missing or access-denied comes back as { path, error }",
                inputSchema: {
                    type: "object",
                    properties: {
                        paths: { type: "array", items: { type: "string" }, description: "Array of note paths to get info for" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["paths"]
                }
            },
            {
                name: "get_frontmatter",
                description: "Extract frontmatter from a note without reading the content",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["path"]
                }
            },
            {
                name: "manage_tags",
                description: "Add, remove, or list tags in a note",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        operation: { type: "string", enum: ["add", "remove", "list"], description: "Operation to perform: 'add', 'remove', or 'list'" },
                        tags: { type: "array", items: { type: "string" }, description: "Array of tags (required for 'add' and 'remove' operations)" }
                    },
                    required: ["path", "operation"]
                }
            },
            {
                name: "get_vault_stats",
                description: "Get vault statistics including total notes, folders, size, and recently modified files. Useful for understanding vault scope before batch operations.",
                inputSchema: {
                    type: "object",
                    properties: {
                        recentCount: { type: "number", description: "Number of recently modified files to return (default: 5, max: 20)", default: 5 },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    }
                }
            },
            {
                name: "list_all_tags",
                description: "List all tags across the vault with occurrence counts. Returns both frontmatter tags and inline #hashtags, deduplicated and sorted by frequency. Use limit and minCount to trim large vaults. Useful for discovering existing tags before creating or organizing notes.",
                inputSchema: {
                    type: "object",
                    properties: {
                        limit: { type: "integer", minimum: 1, description: "Return only the N most frequent tags (default: all)" },
                        minCount: { type: "integer", minimum: 1, description: "Drop tags that occur fewer than this many times (default: 1). Applied before limit" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    }
                }
            },
            {
                name: "wiki_link",
                description: "Read an Obsidian wiki link. Accepts the same syntax as Obsidian: [[Document Name]] or [[Document Name|Display Text]], including table-authored escapes like [[Document Name\\|Display]] and path-qualified links like [[folder/Document Name]]. A #fragment suffix in the input is ignored. Searches the vault for an exact basename match (or exact vault-relative path match when the name contains '/') and returns the file's content. When multiple files share the basename, picks the first (vault root first, then alphabetical by path) and lists the other paths in structuredContent.alternatives. Content is returned bare — ready for direct use in context.",
                inputSchema: {
                    type: "object",
                    properties: {
                        document: {
                            type: "string",
                            description: "The document name — what goes inside [[ ]]. e.g. 'My-Document'. Brackets and display text (|...) are stripped if present. The .md extension is always appended (never include it)."
                        },
                        prettyPrint: {
                            type: "boolean",
                            description: "Format JSON response with indentation (default: false)",
                            default: false
                        }
                    },
                    required: ["document"]
                }
            },
            {
                name: "get_note_outline",
                description: "Get the heading structure of a note without reading its full content. Returns headings with level, text, and line number. Use this first to navigate large notes efficiently, then call read_note_lines to read only the section you need.",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["path"]
                }
            },
            {
                name: "read_note_lines",
                description: "Read a specific line range from a note. Use after get_note_outline to read only the section you need instead of the full file.",
                inputSchema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the note relative to vault root" },
                        startLine: { type: "number", description: "First line to read (1-indexed, inclusive)" },
                        endLine: { type: "number", description: "Last line to read (1-indexed, inclusive)" },
                        prettyPrint: { type: "boolean", description: "Format JSON response with indentation (default: false)", default: false }
                    },
                    required: ["path", "startLine", "endLine"]
                }
            }
        ];
        return {
            tools: annotateTools(readOnly ? tools.filter((tool) => !MUTATING_TOOLS.has(tool.name)) : tools),
        };
    });
    server.setRequestHandler("tools/call", async (request) => {
        const { name: toolName, arguments: args } = request.params;
        const trimmedArgs = trimPaths(args);
        if (readOnly && MUTATING_TOOLS.has(toolName)) {
            return {
                content: [{
                        type: "text",
                        text: `Error: ${toolName} is disabled because MCPVault is running in read-only mode. Restart without --read-only to enable vault mutations.`,
                    }],
                isError: true,
            };
        }
        try {
            switch (toolName) {
                case "read_note": {
                    const note = await fileSystem.readNote(trimmedArgs.path);
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify({ fm: note.frontmatter, content: note.content }, null, indent) }]
                    };
                }
                case "write_note": {
                    const fm = parseFrontmatter(trimmedArgs.frontmatter);
                    await fileSystem.writeNote({
                        path: trimmedArgs.path,
                        content: trimmedArgs.content,
                        ...(fm !== undefined && { frontmatter: fm }),
                        mode: trimmedArgs.mode || 'overwrite'
                    });
                    const writtenPath = fileSystem.normalizePath(trimmedArgs.path);
                    return {
                        content: [{ type: "text", text: `Successfully wrote note: ${writtenPath} (mode: ${trimmedArgs.mode || 'overwrite'})` }]
                    };
                }
                case "patch_note": {
                    const replaceAll = optionalBoolean(trimmedArgs.replaceAll, "replaceAll");
                    const result = await fileSystem.patchNote({
                        path: trimmedArgs.path,
                        oldString: trimmedArgs.oldString,
                        newString: trimmedArgs.newString,
                        ...(replaceAll !== undefined && { replaceAll })
                    });
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                        isError: !result.success
                    };
                }
                case "list_directory": {
                    const requestedPath = normalizeSubtree(fileSystem.normalizePath(trimmedArgs.path || ""));
                    if (isExcluded(requestedPath, defaultExcludePaths)) {
                        throw new Error(`Directory excluded by server configuration: ${requestedPath}`);
                    }
                    const listing = await fileSystem.listDirectory(trimmedArgs.path || "");
                    const prefix = requestedPath ? `${requestedPath}/` : "";
                    const directories = listing.directories.filter((name) => !isExcluded(`${prefix}${name}`, defaultExcludePaths));
                    const files = listing.files.filter((name) => !isExcluded(`${prefix}${name}`, defaultExcludePaths));
                    const indent = optionalBoolean(trimmedArgs.prettyPrint, "prettyPrint") ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify({ dirs: directories, files }, null, indent) }]
                    };
                }
                case "delete_note": {
                    const result = await fileSystem.deleteNote({
                        path: trimmedArgs.path,
                        confirmPath: trimmedArgs.confirmPath,
                        trashMode: trimmedArgs.trashMode
                    });
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                        isError: !result.success
                    };
                }
                case "search_notes": {
                    const results = await searchService.search({
                        query: trimmedArgs.query,
                        limit: trimmedArgs.limit,
                        searchContent: trimmedArgs.searchContent,
                        searchFrontmatter: trimmedArgs.searchFrontmatter,
                        caseSensitive: trimmedArgs.caseSensitive,
                        pathPrefix: trimmedArgs.pathPrefix,
                        excludePaths: mergeExcludePaths(defaultExcludePaths, trimmedArgs.excludePaths)
                    });
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify(results, null, indent) }]
                    };
                }
                case "move_note": {
                    const overwrite = optionalBoolean(trimmedArgs.overwrite, "overwrite");
                    const result = await fileSystem.moveNote({
                        oldPath: trimmedArgs.oldPath,
                        newPath: trimmedArgs.newPath,
                        ...(overwrite !== undefined && { overwrite })
                    });
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                        isError: !result.success
                    };
                }
                case "move_file": {
                    const overwrite = optionalBoolean(trimmedArgs.overwrite, "overwrite");
                    const result = await fileSystem.moveFile({
                        oldPath: trimmedArgs.oldPath,
                        newPath: trimmedArgs.newPath,
                        confirmOldPath: trimmedArgs.confirmOldPath,
                        confirmNewPath: trimmedArgs.confirmNewPath,
                        ...(overwrite !== undefined && { overwrite })
                    });
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                        isError: !result.success
                    };
                }
                case "read_multiple_notes": {
                    const includeContent = optionalBoolean(trimmedArgs.includeContent, "includeContent");
                    const includeFrontmatter = optionalBoolean(trimmedArgs.includeFrontmatter, "includeFrontmatter");
                    const result = await fileSystem.readMultipleNotes({
                        paths: trimmedArgs.paths,
                        ...(includeContent !== undefined && { includeContent }),
                        ...(includeFrontmatter !== undefined && { includeFrontmatter })
                    });
                    const indent = optionalBoolean(trimmedArgs.prettyPrint, "prettyPrint") ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify({ ok: result.successful, err: result.failed }, null, indent) }]
                    };
                }
                case "update_frontmatter": {
                    const fm = parseFrontmatter(trimmedArgs.frontmatter);
                    if (!fm) {
                        throw new Error('frontmatter is required');
                    }
                    const merge = optionalBoolean(trimmedArgs.merge, "merge");
                    await fileSystem.updateFrontmatter({
                        path: trimmedArgs.path,
                        frontmatter: fm,
                        ...(merge !== undefined && { merge })
                    });
                    const updatedPath = fileSystem.normalizePath(trimmedArgs.path);
                    return {
                        content: [{ type: "text", text: `Successfully updated frontmatter for: ${updatedPath}` }]
                    };
                }
                case "get_notes_info": {
                    const result = await fileSystem.getNotesInfo(trimmedArgs.paths);
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, indent) }]
                    };
                }
                case "get_frontmatter": {
                    const note = await fileSystem.readNote(trimmedArgs.path);
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify(note.frontmatter, null, indent) }]
                    };
                }
                case "manage_tags": {
                    const result = await fileSystem.manageTags({
                        path: trimmedArgs.path,
                        operation: trimmedArgs.operation,
                        tags: trimmedArgs.tags
                    });
                    return {
                        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                        isError: !result.success
                    };
                }
                case "get_vault_stats": {
                    const recentCount = Math.min(trimmedArgs.recentCount || 5, 20);
                    const stats = await fileSystem.getVaultStats(recentCount, defaultExcludePaths);
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify({ notes: stats.totalNotes, folders: stats.totalFolders, size: stats.totalSize, recent: stats.recentlyModified }, null, indent) }]
                    };
                }
                case "list_all_tags": {
                    const tags = await fileSystem.listAllTags({
                        limit: optionalPositiveInteger(trimmedArgs.limit, "limit"),
                        minCount: optionalPositiveInteger(trimmedArgs.minCount, "minCount"),
                        excludePaths: defaultExcludePaths
                    });
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify(tags, null, indent) }]
                    };
                }
                case "wiki_link":
                    return await handleWikiLinkTool(fileSystem, trimmedArgs, defaultExcludePaths);
                case "get_note_outline": {
                    const headings = await fileSystem.getNoteOutline(trimmedArgs.path);
                    const indent = trimmedArgs.prettyPrint ? 2 : undefined;
                    return {
                        content: [{ type: "text", text: JSON.stringify(headings, null, indent) }]
                    };
                }
                case "read_note_lines": {
                    const text = await fileSystem.readNoteLines({
                        path: trimmedArgs.path,
                        startLine: trimmedArgs.startLine,
                        endLine: trimmedArgs.endLine
                    });
                    return {
                        content: [{ type: "text", text }]
                    };
                }
                default:
                    throw new Error(`Unknown tool: ${toolName}`);
            }
        }
        catch (error) {
            return {
                content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}` }],
                isError: true
            };
        }
    });
    return server;
}
function trimPaths(args) {
    const trimmed = { ...args };
    if (trimmed.path && typeof trimmed.path === 'string')
        trimmed.path = trimmed.path.trim();
    if (trimmed.oldPath && typeof trimmed.oldPath === 'string')
        trimmed.oldPath = trimmed.oldPath.trim();
    if (trimmed.newPath && typeof trimmed.newPath === 'string')
        trimmed.newPath = trimmed.newPath.trim();
    if (trimmed.confirmPath && typeof trimmed.confirmPath === 'string')
        trimmed.confirmPath = trimmed.confirmPath.trim();
    if (trimmed.confirmOldPath && typeof trimmed.confirmOldPath === 'string')
        trimmed.confirmOldPath = trimmed.confirmOldPath.trim();
    if (trimmed.confirmNewPath && typeof trimmed.confirmNewPath === 'string')
        trimmed.confirmNewPath = trimmed.confirmNewPath.trim();
    if (trimmed.paths && Array.isArray(trimmed.paths)) {
        trimmed.paths = trimmed.paths.map((p) => typeof p === 'string' ? p.trim() : p);
    }
    if (trimmed.excludePaths && Array.isArray(trimmed.excludePaths)) {
        trimmed.excludePaths = trimmed.excludePaths.map((p) => typeof p === 'string' ? p.trim() : p);
    }
    return trimmed;
}
const READ_ONLY_TOOLS = new Set([
    "read_note",
    "list_directory",
    "search_notes",
    "read_multiple_notes",
    "get_notes_info",
    "get_frontmatter",
    "get_vault_stats",
    "list_all_tags",
    "wiki_link",
    "get_note_outline",
    "read_note_lines",
]);
function annotateTools(tools) {
    return tools.map((tool) => {
        const mutates = MUTATING_TOOLS.has(tool.name);
        if (mutates === READ_ONLY_TOOLS.has(tool.name))
            throw new Error(`Unclassified MCP tool: ${tool.name}`);
        return {
            ...tool,
            annotations: { readOnlyHint: !mutates, destructiveHint: mutates, openWorldHint: false },
        };
    });
}
