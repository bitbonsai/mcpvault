import { test, expect, beforeEach, afterEach } from "vitest";
import { createServer, validateDisabledTools } from "./createServer.js";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

let testVaultPath: string;

beforeEach(async () => {
  testVaultPath = await mkdtemp(join(tmpdir(), "mcpvault-test-"));
});

afterEach(async () => {
  try {
    await rm(testVaultPath, { recursive: true });
  } catch {
    // Ignore cleanup errors
  }
});

test("createServer returns a Server instance", () => {
  const server = createServer(testVaultPath, { version: "1.0.0" });
  expect(server).toBeDefined();
  expect(typeof server.connect).toBe("function");
});

test("server registers 18 tools", async () => {
  const server = createServer(testVaultPath, { version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const client = new Client({ name: "test-client", version: "1.0.0" });

  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);

  const result = await client.listTools();
  expect(result.tools).toHaveLength(18);

  const toolNames = result.tools.map((t) => t.name).sort();
  expect(toolNames).toEqual([
    "delete_note",
    "get_frontmatter",
    "get_note_outline",
    "get_notes_info",
    "get_vault_stats",
    "list_all_tags",
    "list_directory",
    "manage_tags",
    "move_file",
    "move_note",
    "patch_note",
    "read_multiple_notes",
    "read_note",
    "read_note_lines",
    "search_notes",
    "update_frontmatter",
    "wiki_link",
    "write_note",
  ]);

  await client.close();
  await server.close();
});

test("server can read and write notes via tools", async () => {
  const server = createServer(testVaultPath, { version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const client = new Client({ name: "test-client", version: "1.0.0" });

  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);

  // Write a note
  await client.callTool({ name: "write_note", arguments: { path: "test.md", content: "# Hello World" } });

  // Read it back
  const result = await client.callTool({ name: "read_note", arguments: { path: "test.md" } });
  const parsed = JSON.parse((result.content as any)[0].text);
  expect(parsed.content).toContain("Hello World");

  await client.close();
  await server.close();
});

test("custom options are applied", () => {
  const server = createServer(testVaultPath, {
    name: "custom-name",
    version: "2.0.0",
  });
  expect(server).toBeDefined();
});

async function connectClient(options: Parameters<typeof createServer>[1] = {}) {
  const server = createServer(testVaultPath, { version: "1.0.0", ...options });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);
  return { server, client };
}

test("default exclusions hide discovery results without blocking direct reads", async () => {
  await mkdir(join(testVaultPath, "Archive"), { recursive: true });
  await mkdir(join(testVaultPath, "Active"), { recursive: true });
  await writeFile(join(testVaultPath, "Archive/hidden.md"), "# Hidden\n\nshared needle");
  await writeFile(join(testVaultPath, "Active/visible.md"), "# Visible\n\nshared needle");

  const { server, client } = await connectClient({ excludePaths: [" Archive/ "] });
  try {
    const rootListing = await client.callTool({
      name: "list_directory",
      arguments: { path: "." },
    });
    const listed = JSON.parse((rootListing.content as any)[0].text);
    expect(listed.dirs).toEqual(["Active"]);

    const excludedListing = await client.callTool({
      name: "list_directory",
      arguments: { path: "Active/../Archive" },
    });
    expect(excludedListing.isError).toBe(true);
    expect((excludedListing.content as any)[0].text).toContain("excluded by server configuration");

    const search = await client.callTool({
      name: "search_notes",
      arguments: { query: "shared needle" },
    });
    expect(JSON.parse((search.content as any)[0].text).map((result: any) => result.p)).toEqual([
      "Active/visible.md",
    ]);

    const additionalPerCallExclude = await client.callTool({
      name: "search_notes",
      arguments: { query: "shared needle", excludePaths: ["Active"] },
    });
    expect(JSON.parse((additionalPerCallExclude.content as any)[0].text)).toEqual([]);

    const directWrite = await client.callTool({
      name: "write_note",
      arguments: { path: "Archive/hidden.md", content: "updated hidden content" },
    });
    expect(directWrite.isError).toBeFalsy();

    const directRead = await client.callTool({
      name: "read_note",
      arguments: { path: "Archive/hidden.md" },
    });
    expect(directRead.isError).toBeFalsy();
    expect((directRead.content as any)[0].text).toContain("updated hidden content");
  } finally {
    await client.close();
    await server.close();
  }
});

test("default exclusions apply to get_vault_stats, list_all_tags, and wiki_link (#318)", async () => {
  await mkdir(join(testVaultPath, "Private"), { recursive: true });
  await mkdir(join(testVaultPath, "Public"), { recursive: true });
  await writeFile(join(testVaultPath, "Private/Secret.md"), "# Secret\n#privateonly #shared");
  await writeFile(join(testVaultPath, "Public/Visible.md"), "# Visible\n#publiconly #shared");

  const { server, client } = await connectClient({ excludePaths: [" ./Private/// "] });
  try {
    const statsRes = await client.callTool({
      name: "get_vault_stats",
      arguments: {},
    });
    const stats = JSON.parse((statsRes.content as any)[0].text);
    expect(stats.notes).toBe(1);
    expect(stats.folders).toBe(1);
    expect(stats.recent.map((r: any) => r.path)).toEqual(["Public/Visible.md"]);

    const tagsRes = await client.callTool({
      name: "list_all_tags",
      arguments: {},
    });
    expect(JSON.parse((tagsRes.content as any)[0].text)).toEqual([
      { tag: "publiconly", count: 1 },
      { tag: "shared", count: 1 },
    ]);

    const visibleLink = await client.callTool({
      name: "wiki_link",
      arguments: { document: "Visible" },
    });
    expect(visibleLink.isError).toBeFalsy();
    expect(JSON.parse((visibleLink.content as any)[0].text).path).toBe("Public/Visible.md");

    const hiddenLink = await client.callTool({
      name: "wiki_link",
      arguments: { document: "Secret" },
    });
    expect(hiddenLink.isError).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});

test("list_all_tags supports limit and minCount and rejects invalid values (#291)", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "a.md"), "# A\n#alpha #beta #gamma");
    await writeFile(join(testVaultPath, "b.md"), "# B\n#alpha #beta");

    const full = await client.callTool({ name: "list_all_tags", arguments: {} });
    expect(JSON.parse((full.content as any)[0].text)).toEqual([
      { tag: "alpha", count: 2 },
      { tag: "beta", count: 2 },
      { tag: "gamma", count: 1 }
    ]);

    const trimmed = await client.callTool({ name: "list_all_tags", arguments: { minCount: 2, limit: 1 } });
    expect(JSON.parse((trimmed.content as any)[0].text)).toEqual([{ tag: "alpha", count: 2 }]);

    for (const [key, value] of [["limit", 0], ["limit", 1.5], ["minCount", -1], ["minCount", "2"]] as const) {
      const bad = await client.callTool({ name: "list_all_tags", arguments: { [key]: value } });
      expect(bad.isError).toBe(true);
      expect((bad.content as any)[0].text).toContain(`${key} must be a positive integer`);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link returns isError on invalid syntax (backslash in parsed)", async () => {
  const { server, client } = await connectClient();
  try {
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "[[Foo\\\\|Bar]]" },
    });
    expect(result.isError).toBe(true);
    const text = (result.content as any)[0].text as string;
    expect(text).toMatch(/Invalid wiki-link syntax/);
    expect((result.structuredContent as any).rawInput).toBe("[[Foo\\\\|Bar]]");
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link returns isError on zero match with document echo", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "Other.md"), "# Other");
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "Missing" },
    });
    expect(result.isError).toBe(true);
    const text = (result.content as any)[0].text as string;
    expect(text).toContain("Missing");
    expect(text).toContain("search_notes");
    const sc = result.structuredContent as any;
    expect(sc.document).toBe("Missing");
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link single match omits alternatives", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "Note.md"), "# Note\n\nbody");
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "Note" },
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as any;
    expect(sc.document).toBe("Note");
    expect(sc.path).toBe("Note.md");
    expect("alternatives" in sc).toBe(false);
    expect(sc.ambiguous).toBeUndefined();
    expect(sc.matches).toBeUndefined();
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link multi match resolves first sorted path and lists alternatives", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "Note.md"), "# Root Note");
    await mkdir(join(testVaultPath, "deep"), { recursive: true });
    await writeFile(join(testVaultPath, "deep/Note.md"), "# Deep Note");
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "[[Note]]" },
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as any;
    expect(sc.path).toBe("Note.md");
    expect(sc.alternatives).toEqual(["deep/Note.md"]);
    expect(sc.ambiguous).toBeUndefined();
    expect(sc.matches).toBeUndefined();
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link unescapes table-authored \\| inside brackets", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "My Document.md"), "# My Document\n\ncontent");
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "[[My Document\\|Displayed]]" },
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as any;
    expect(sc.document).toBe("My Document");
    expect(sc.path).toBe("My Document.md");
  } finally {
    await client.close();
    await server.close();
  }
});

test("wiki_link resolves path-qualified link to the exact file", async () => {
  const { server, client } = await connectClient();
  try {
    await writeFile(join(testVaultPath, "Note.md"), "# Root Note");
    await mkdir(join(testVaultPath, "deep"), { recursive: true });
    await writeFile(join(testVaultPath, "deep/Note.md"), "# Deep Note");
    const result = await client.callTool({
      name: "wiki_link",
      arguments: { document: "[[deep/Note]]" },
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as any;
    expect(sc.document).toBe("deep/Note");
    expect(sc.path).toBe("deep/Note.md");
    expect("alternatives" in sc).toBe(false);
  } finally {
    await client.close();
    await server.close();
  }
});

test("unknown disabled tools fail validation and server construction", () => {
  for (const name of ["delete_not", "DELETE_NOTE"]) {
    expect(() => validateDisabledTools([name])).toThrow(`Unknown tool "${name}"`);
    expect(() => createServer(testVaultPath, { disabledTools: [name] })).toThrow(name);
  }
});

test("disabled tools are hidden and blocked while writing and patching still work", async () => {
  await writeFile(join(testVaultPath, "source.md"), "Original");
  await writeFile(join(testVaultPath, "file.txt"), "Attachment");
  const disabledTools = ["delete_note", "move_note", "move_file"];
  const { server, client } = await connectClient({ disabledTools });
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toHaveLength(15);
    for (const name of disabledTools) {
      expect(names).not.toContain(name);
    }
    expect(names).toEqual(expect.arrayContaining(["write_note", "patch_note"]));

    for (const call of [
      { name: "delete_note", arguments: { path: "source.md", confirmPath: "source.md" } },
      { name: "move_note", arguments: { oldPath: "source.md", newPath: "moved.md" } },
      { name: "move_file", arguments: {
        oldPath: "file.txt", newPath: "moved.txt",
        confirmOldPath: "file.txt", confirmNewPath: "moved.txt",
      } },
    ]) {
      const result = await client.callTool(call);
      expect(result.isError).toBe(true);
      expect((result.content as any)[0].text).toContain(`${call.name} is disabled`);
    }
    expect(await readFile(join(testVaultPath, "source.md"), "utf8")).toBe("Original");
    expect(await readFile(join(testVaultPath, "file.txt"), "utf8")).toBe("Attachment");
    for (const path of ["moved.md", "moved.txt"]) {
      await expect(readFile(join(testVaultPath, path))).rejects.toMatchObject({ code: "ENOENT" });
    }

    const write = await client.callTool({
      name: "write_note", arguments: { path: "new.md", content: "Before" },
    });
    expect(write.isError).toBeFalsy();
    const patch = await client.callTool({
      name: "patch_note", arguments: { path: "new.md", oldString: "Before", newString: "After" },
    });
    expect(patch.isError).toBeFalsy();
    expect(await readFile(join(testVaultPath, "new.md"), "utf8")).toContain("After");
  } finally {
    await client.close();
    await server.close();
  }
});

test("disabled read tools combine with read-only mode", async () => {
  const { server, client } = await connectClient({ readOnly: true, disabledTools: ["read_note"] });
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toHaveLength(10);
    expect(names).not.toContain("read_note");
    expect(names).not.toContain("write_note");
    const read = await client.callTool({ name: "read_note", arguments: { path: "note.md" } });
    expect(read.isError).toBe(true);
    expect((read.content as any)[0].text).toContain("read_note is disabled");
    const write = await client.callTool({
      name: "write_note", arguments: { path: "note.md", content: "Blocked" },
    });
    expect(write.isError).toBe(true);
    expect((write.content as any)[0].text).toContain("running in read-only mode");
  } finally {
    await client.close();
    await server.close();
  }
});

test("read-only mode exposes read tools and rejects every vault mutation", async () => {
  await writeFile(join(testVaultPath, "existing.md"), "# Existing\n\nSafe content");

  const server = createServer(testVaultPath, {
    version: "1.0.0",
    readOnly: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "read-only-client", version: "1.0.0" });
  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);

  try {
    const listedTools = await client.listTools();
    const toolNames = listedTools.tools.map((tool) => tool.name);
    expect(toolNames).toHaveLength(11);
    expect(toolNames).toContain("read_note");
    expect(toolNames).toContain("search_notes");
    expect(toolNames).not.toContain("write_note");
    expect(toolNames).not.toContain("manage_tags");

    const readResult = await client.callTool({
      name: "read_note",
      arguments: { path: "existing.md" },
    });
    expect(readResult.isError).toBeFalsy();
    expect((readResult.content as any)[0].text).toContain("Safe content");

    const mutations = [
      { name: "write_note", arguments: { path: "blocked.md", content: "blocked" } },
      { name: "patch_note", arguments: { path: "existing.md", oldString: "Safe", newString: "Changed" } },
      { name: "delete_note", arguments: { path: "existing.md", confirmPath: "existing.md" } },
      { name: "move_note", arguments: { oldPath: "existing.md", newPath: "moved.md" } },
      { name: "move_file", arguments: { oldPath: "existing.md", newPath: "moved.md", confirmOldPath: "existing.md", confirmNewPath: "moved.md" } },
      { name: "update_frontmatter", arguments: { path: "existing.md", frontmatter: { status: "changed" } } },
      { name: "manage_tags", arguments: { path: "existing.md", operation: "list" } },
    ];

    for (const mutation of mutations) {
      const result = await client.callTool(mutation);
      expect(result.isError, `${mutation.name} should be blocked`).toBe(true);
      expect((result.content as any)[0].text).toContain("read-only mode");
    }

    await expect(readFile(join(testVaultPath, "blocked.md"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await readFile(join(testVaultPath, "existing.md"), "utf8")).toBe(
      "# Existing\n\nSafe content",
    );
  } finally {
    await client.close();
    await server.close();
  }
});

test("failed directory move_note is followed by list, read, and a valid move", async () => {
  await mkdir(join(testVaultPath, "dir-source"));
  await mkdir(join(testVaultPath, "dir-target"));
  await writeFile(join(testVaultPath, "dir-source/nested.md"), "nested");
  await writeFile(join(testVaultPath, "keep.md"), "---\ntitle: Keep\n---\n\nKeep body\n");

  const { server, client } = await connectClient();
  try {
    const sourceMove = await client.callTool({
      name: "move_note",
      arguments: { oldPath: "dir-source", newPath: "should-not-exist/out.md" },
    });
    expect(sourceMove.isError).toBe(true);
    const sourceBody = JSON.parse((sourceMove.content as any)[0].text);
    expect(sourceBody.success).toBe(false);
    expect(sourceBody.message).toContain("Source path is a directory: dir-source");
    expect(sourceBody.message).toContain("file path");

    const targetMove = await client.callTool({
      name: "move_note",
      arguments: { oldPath: "keep.md", newPath: "dir-target", overwrite: true },
    });
    expect(targetMove.isError).toBe(true);
    const targetBody = JSON.parse((targetMove.content as any)[0].text);
    expect(targetBody.success).toBe(false);
    expect(targetBody.message).toContain("Target path is a directory: dir-target");
    expect(targetBody.message).not.toContain("overwrite");

    const listingResult = await client.callTool({
      name: "list_directory",
      arguments: {},
    });
    expect(listingResult.isError).toBeFalsy();
    const listing = JSON.parse((listingResult.content as any)[0].text);
    expect(listing.files).toContain("keep.md");
    expect(listing.dirs).toEqual(expect.arrayContaining(["dir-source", "dir-target"]));
    expect(listing.dirs).not.toContain("should-not-exist");

    const readResult = await client.callTool({
      name: "read_note",
      arguments: { path: "keep.md" },
    });
    expect(readResult.isError).toBeFalsy();
    const note = JSON.parse((readResult.content as any)[0].text);
    expect(note.fm.title).toBe("Keep");
    expect(note.content).toContain("Keep body");

    const validMove = await client.callTool({
      name: "move_note",
      arguments: { oldPath: "keep.md", newPath: "moved/keep.md" },
    });
    expect(validMove.isError).toBeFalsy();
    const moved = JSON.parse((validMove.content as any)[0].text);
    expect(moved.success).toBe(true);
    expect(await readFile(join(testVaultPath, "moved/keep.md"), "utf8")).toContain("Keep body");
    await expect(readFile(join(testVaultPath, "keep.md"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(testVaultPath, "dir-source/nested.md"), "utf8")).toBe("nested");
  } finally {
    await client.close();
    await server.close();
  }
}, 10_000);

test("rejects non-boolean flags and invalid destructive modes without mutating files", async () => {
  await writeFile(join(testVaultPath, "source.md"), "src");
  await writeFile(join(testVaultPath, "target.md"), "saved");

  const { server, client } = await connectClient({ excludePaths: ["Archive"] });
  try {
    const badMove = await client.callTool({
      name: "move_note",
      arguments: { oldPath: "source.md", newPath: "target.md", overwrite: "false" } as any,
    });
    expect(badMove.isError).toBe(true);
    expect(await readFile(join(testVaultPath, "target.md"), "utf8")).toBe("saved");
    expect(await readFile(join(testVaultPath, "source.md"), "utf8")).toBe("src");

    const badDelete = await client.callTool({
      name: "delete_note",
      arguments: { path: "target.md", confirmPath: "target.md", trashMode: "vault" } as any,
    });
    expect(badDelete.isError).toBe(true);
    expect(await readFile(join(testVaultPath, "target.md"), "utf8")).toBe("saved");

    await mkdir(join(testVaultPath, "Archive"), { recursive: true });
    await writeFile(join(testVaultPath, "Archive/old.md"), "old");
    const absExcluded = await client.callTool({
      name: "list_directory",
      arguments: { path: join(testVaultPath, "Archive") },
    });
    expect(absExcluded.isError).toBe(true);
    expect((absExcluded.content as any)[0].text).toContain("excluded by server configuration");
  } finally {
    await client.close();
    await server.close();
  }
});

test("MCP tool annotations classify every tool through the public client API", async () => {
  const { server, client } = await connectClient();
  const readTools = new Set(["read_note","list_directory","search_notes","read_multiple_notes","get_notes_info","get_frontmatter","get_vault_stats","list_all_tags","wiki_link","get_note_outline","read_note_lines"]);
  const mutatingTools = new Set(["write_note","patch_note","delete_note","move_note","move_file","update_frontmatter","manage_tags"]);
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...readTools, ...mutatingTools].sort());
    for (const tool of tools) {
      const isRead = readTools.has(tool.name);
      expect(tool.annotations, `${tool.name} missing annotations`).toMatchObject({
        readOnlyHint: isRead,
        destructiveHint: !isRead,
        openWorldHint: false,
      });
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test("rejects absolute paths outside the vault and reports vault-relative path for in-vault writes (#311)", async () => {
  const { server, client } = await connectClient();
  try {
    const outside = await client.callTool({
      name: "write_note",
      arguments: { path: "/tmp/outside-vault/leak.md", content: "nope" },
    });
    expect(outside.isError).toBe(true);
    expect((outside.content as any)[0].text).toContain("Path traversal not allowed");
    await expect(readFile(join(testVaultPath, "tmp/outside-vault/leak.md"))).rejects.toMatchObject({ code: "ENOENT" });

    const insideAbs = join(testVaultPath, "nested/inside.md");
    const inside = await client.callTool({
      name: "write_note",
      arguments: { path: insideAbs, content: "ok" },
    });
    expect(inside.isError).toBeFalsy();
    expect((inside.content as any)[0].text).toContain("Successfully wrote note: nested/inside.md");
    expect(await readFile(insideAbs, "utf8")).toBe("ok");

    const rootList = await client.callTool({
      name: "list_directory",
      arguments: { path: "/" },
    });
    expect(rootList.isError).toBeFalsy();
    expect(JSON.parse((rootList.content as any)[0].text).dirs).toContain("nested");
  } finally {
    await client.close();
    await server.close();
  }
});

test("linked notes respect server opt-in and read-only mode across MCP tools", async () => {
  const external = await mkdtemp(join(tmpdir(), "mcpvault-linked-"));
  try {
    await writeFile(join(external, "Plan.md"), "needle #shared");
    await symlink(external, join(testVaultPath, "Shared"), "dir");
    const path = "Shared/Plan.md";
    for (const options of [{}, { followSymlinks: true, readOnly: true }, { followSymlinks: true }]) {
      const { client, server } = await connectClient(options);
      try {
        const read = await client.callTool({ name: "read_note", arguments: { path } });
        if (!options.followSymlinks) {
          expect(read.isError).toBe(true);
          continue;
        }
        expect(read.isError).toBeFalsy();
        expect(JSON.stringify(read.content)).toContain("needle");
        const patch = await client.callTool({ name: "patch_note", arguments: { path, oldString: "needle", newString: "updated" } });
        if (options.readOnly) {
          expect(patch.isError).toBe(true);
          continue;
        }
        expect(patch.isError).toBe(true);
        const json = async (name: string, args = {}) => {
          const result = await client.callTool({ name, arguments: args });
          expect(result.isError).toBeFalsy();
          return JSON.parse((result.content as any)[0].text);
        };
        expect((await json("list_directory")).dirs).toEqual(["Shared"]);
        expect(await json("search_notes", { query: "needle" })).toMatchObject([{ p: path }]);
        expect((await json("get_vault_stats")).notes).toBe(1);
        expect(await json("list_all_tags")).toEqual([{ tag: "shared", count: 1 }]);
        const wiki = await client.callTool({ name: "wiki_link", arguments: { document: "Plan" } });
        expect(wiki.structuredContent).toMatchObject({ path });
      } finally {
        await client.close();
        await server.close();
      }
    }
  } finally {
    await rm(external, { recursive: true, force: true });
  }
});

test("move_note reports backlinks and ambiguous bare names via MCP without rewriting notes (#274)", async () => {
  await mkdir(join(testVaultPath, "notes"), { recursive: true });
  await mkdir(join(testVaultPath, "Archive"), { recursive: true });
  await writeFile(join(testVaultPath, "notes/Target.md"), "# Target\n");
  await writeFile(join(testVaultPath, "ref-b.md"), "| [[Target\\|alias]] | and `[[Target]]`\n");
  await writeFile(join(testVaultPath, "ref-a.md"), "See ![[notes/Target#Sec]]\n");
  await writeFile(join(testVaultPath, "Archive/excluded.md"), "See [[Target]]\n");
  await writeFile(join(testVaultPath, "Archive/Target.md"), "# Excluded duplicate\n");

  const { server, client } = await connectClient({ excludePaths: ["Archive"] });
  try {
    const { tools } = await client.listTools();
    const moveTool = tools.find((t) => t.name === "move_note");
    expect(moveTool?.inputSchema.properties).toHaveProperty("updateLinks.default", false);

    const moveRes = await client.callTool({
      name: "move_note",
      arguments: {
        oldPath: join(testVaultPath, "notes/Target.md"),
        newPath: join(testVaultPath, "notes/Renamed.md"),
      },
    });
    expect(moveRes.isError).toBeFalsy();
    const text = (moveRes.content as any)[0].text as string;
    expect(text).not.toContain(testVaultPath);
    const payload = JSON.parse(text);
    expect(payload.success).toBe(true);
    expect(payload.linkedFrom).toEqual(["ref-a.md", "ref-b.md"]);
    expect(payload.ambiguousLinksSkipped).toBeUndefined();

    // Report-only: referrers untouched.
    expect(await readFile(join(testVaultPath, "ref-a.md"), "utf8")).toBe("See ![[notes/Target#Sec]]\n");
    expect(await readFile(join(testVaultPath, "ref-b.md"), "utf8")).toBe("| [[Target\\|alias]] | and `[[Target]]`\n");

    await writeFile(join(testVaultPath, "live.md"), "[[Renamed#A|B]]");
    const repair = await client.callTool({ name: "move_note", arguments: {
      oldPath: "notes/Renamed.md", newPath: "notes/Fixed.md", updateLinks: true,
    }});
    expect(JSON.parse((repair.content as any)[0].text).linksUpdated).toEqual(["live.md"]);
    expect(await readFile(join(testVaultPath, "live.md"), "utf8")).toBe("[[Fixed#A|B]]");

    // Root duplicate ambiguity via MCP.
    await writeFile(join(testVaultPath, "Dup.md"), "# Root dup\n");
    await writeFile(join(testVaultPath, "notes/Dup.md"), "# Nested dup\n");
    await writeFile(join(testVaultPath, "bare-dup.md"), "See [[Dup]].\n");
    await writeFile(join(testVaultPath, "qual-dup.md"), "See [[notes/Dup]] and [[Dup]].\n");

    const dupMove = await client.callTool({
      name: "move_note",
      arguments: { oldPath: "Dup.md", newPath: "DupMoved.md" },
    });
    expect(dupMove.isError).toBeFalsy();
    const dupPayload = JSON.parse((dupMove.content as any)[0].text);
    expect(dupPayload.linkedFrom).toEqual([]);
    expect(dupPayload.ambiguousLinksSkipped).toEqual(["bare-dup.md", "qual-dup.md"]);

    // move_file stays unchanged (no linkedFrom).
    const moveFileRes = await client.callTool({
      name: "move_file",
      arguments: {
        oldPath: "notes/Fixed.md",
        newPath: "notes/Final.md",
        confirmOldPath: "notes/Fixed.md",
        confirmNewPath: "notes/Final.md",
      },
    });
    expect(moveFileRes.isError).toBeFalsy();
    const moveFilePayload = JSON.parse((moveFileRes.content as any)[0].text);
    expect(moveFilePayload.linkedFrom).toBeUndefined();
    expect(moveFilePayload.ambiguousLinksSkipped).toBeUndefined();
  } finally {
    await client.close();
    await server.close();
  }
});
