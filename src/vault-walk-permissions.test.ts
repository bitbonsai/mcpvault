import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const blockedDirs = new Map<string, "EACCES" | "EPERM" | "EIO">();
const blockedStats = new Map<string, "EACCES" | "EPERM" | "ENOENT">();
const blockedReads = new Map<string, "EACCES" | "EPERM" | "EIO">();

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readdir: vi.fn(async (path: Parameters<typeof actual.readdir>[0], options?: any) => {
      const code = blockedDirs.get(resolve(String(path)));
      if (code) {
        throw Object.assign(new Error(`${code}: cannot read ${String(path)}`), { code });
      }
      return actual.readdir(path, options);
    }),
    readFile: vi.fn(async (path: Parameters<typeof actual.readFile>[0], options?: any) => {
      const code = blockedReads.get(resolve(String(path)));
      if (code) {
        throw Object.assign(new Error(`${code}: cannot read ${String(path)}`), { code });
      }
      return actual.readFile(path, options);
    }),
    stat: vi.fn(async (path: Parameters<typeof actual.stat>[0], options?: any) => {
      const code = blockedStats.get(resolve(String(path)));
      if (code) {
        throw Object.assign(new Error(`${code}: cannot stat ${String(path)}`), { code });
      }
      return actual.stat(path, options);
    }),
  };
});

import { FileSystemService } from "./filesystem.js";
import { FrontmatterHandler } from "./frontmatter.js";
import { PathFilter } from "./pathfilter.js";

describe("vault walks handle unreadable directories and files (#318)", () => {
  let vaultPath: string;
  // FileSystemService canonicalizes the vault root through realpathSync.native
  // and walks from that resolved path, so the mocked fs calls never see the
  // lexical mkdtemp path. Block keys must use the resolved root or they never
  // fire when os.tmpdir() itself goes through a symlink (/tmp, /var/folders).
  let walkRoot: string;
  let fsService: FileSystemService;

  beforeEach(async () => {
    blockedDirs.clear();
    blockedStats.clear();
    blockedReads.clear();
    vaultPath = await mkdtemp(join(tmpdir(), "mcpvault-walk-perm-"));
    fsService = new FileSystemService(vaultPath, new PathFilter(), new FrontmatterHandler());
    walkRoot = fsService.getVaultPath();

    await mkdir(join(vaultPath, "public"), { recursive: true });
    await mkdir(join(vaultPath, "private"), { recursive: true });
    await mkdir(join(vaultPath, "restricted"), { recursive: true });

    await writeFile(join(vaultPath, "root.md"), "# Root\n#common #rootonly");
    await writeFile(join(vaultPath, "public/Target.md"), "# Target\n#common #publiconly");
    await writeFile(join(vaultPath, "private/Target.md"), "# Secret\n#secrettag");
    await writeFile(join(vaultPath, "restricted/Hidden.md"), "# Hidden\n#restrictedtag");
  });

  afterEach(async () => {
    blockedDirs.clear();
    blockedStats.clear();
    blockedReads.clear();
    await rm(vaultPath, { recursive: true, force: true });
  });

  test("listAllTags skips EACCES and EPERM subdirectories", async () => {
    blockedDirs.set(resolve(join(walkRoot, "private")), "EACCES");
    blockedDirs.set(resolve(join(walkRoot, "restricted")), "EPERM");

    const tags = await fsService.listAllTags();
    expect(tags).toEqual([
      { tag: "common", count: 2 },
      { tag: "publiconly", count: 1 },
      { tag: "rootonly", count: 1 },
    ]);
  });

  test("getVaultStats skips EACCES and EPERM subdirectories and omits them from folder count", async () => {
    blockedDirs.set(resolve(join(walkRoot, "private")), "EACCES");
    blockedDirs.set(resolve(join(walkRoot, "restricted")), "EPERM");

    const stats = await fsService.getVaultStats();
    expect(stats.totalNotes).toBe(2);
    expect(stats.totalFolders).toBe(1);
    expect(stats.recentlyModified.map((f) => f.path).sort()).toEqual(["public/Target.md", "root.md"]);
  });

  test("getVaultStats skips files whose stat throws EACCES/EPERM/ENOENT", async () => {
    blockedDirs.set(resolve(join(walkRoot, "private")), "EACCES");
    blockedDirs.set(resolve(join(walkRoot, "restricted")), "EPERM");
    blockedStats.set(resolve(join(walkRoot, "root.md")), "EACCES");

    const stats = await fsService.getVaultStats();
    expect(stats.totalNotes).toBe(1);
    expect(stats.recentlyModified.map((f) => f.path)).toEqual(["public/Target.md"]);
  });

  test("findPathForWikiLink skips EACCES and EPERM subdirectories", async () => {
    blockedDirs.set(resolve(join(walkRoot, "private")), "EACCES");
    blockedDirs.set(resolve(join(walkRoot, "restricted")), "EPERM");

    const matches = await fsService.findPathForWikiLink("Target");
    expect(matches).toEqual(["public/Target.md"]);

    const hiddenMatches = await fsService.findPathForWikiLink("Hidden");
    expect(hiddenMatches).toEqual([]);
  });

  test("non-permission errors and unreadable vault root still throw", async () => {
    blockedDirs.set(resolve(join(walkRoot, "private")), "EIO");
    await expect(fsService.listAllTags()).rejects.toThrow(/EIO/);
    await expect(fsService.getVaultStats()).rejects.toThrow(/EIO/);
    await expect(fsService.findPathForWikiLink("Target")).rejects.toThrow(/EIO/);

    blockedDirs.clear();
    blockedDirs.set(walkRoot, "EACCES");
    await expect(fsService.listAllTags()).rejects.toThrow(/EACCES/);
    await expect(fsService.getVaultStats()).rejects.toThrow(/EACCES/);
    await expect(fsService.findPathForWikiLink("Target")).rejects.toThrow(/EACCES/);
  });

  test("moveNote reports incomplete backlink scan on unreadable dirs/files without failing the move or leaking absolute paths (#274)", async () => {
    await writeFile(join(vaultPath, "root.md"), "Links to [[Target]].\n");
    await writeFile(join(vaultPath, "public/unreadable.md"), "Links to [[Target]].\n");
    blockedDirs.set(resolve(join(walkRoot, "private")), "EACCES");
    blockedDirs.set(resolve(join(walkRoot, "restricted")), "EIO");
    blockedReads.set(resolve(join(walkRoot, "public/unreadable.md")), "EACCES");

    const moved = await fsService.moveNote({ oldPath: "public/Target.md", newPath: "public/Renamed.md" });

    expect(moved.success).toBe(true);
    expect(moved.linkedFrom).toEqual(["root.md"]);
    expect(moved.backlinkScanIncomplete).toBe(true);
    expect(moved.message).toContain("incomplete");
    expect(moved.message).toContain("2 unreadable directories");
    expect(moved.message).toContain("1 unreadable file");
    expect(JSON.stringify(moved)).not.toContain(vaultPath);
    expect(JSON.stringify(moved)).not.toContain(walkRoot);
  });

  test("moveNote counts an unreadable linked folder as an incomplete backlink scan (#73)", async () => {
    const external = await mkdtemp(join(tmpdir(), "mcpvault-walk-ext-"));
    try {
      await mkdir(join(external, "locked"));
      await writeFile(join(external, "Plan.md"), "Links to [[public/Target]].\n");
      await symlink(external, join(vaultPath, "Shared"), "dir");
      blockedDirs.set(resolve(join(walkRoot, "Shared/locked")), "EACCES");
      const linked = new FileSystemService(vaultPath, new PathFilter(), new FrontmatterHandler(), { followSymlinks: true });

      const moved = await linked.moveNote({ oldPath: "public/Target.md", newPath: "public/Renamed.md" });

      expect(moved).toMatchObject({ success: true, linkedFrom: ["Shared/Plan.md"], backlinkScanIncomplete: true });
      expect(moved.message).toContain("1 unreadable directory");
    } finally {
      await rm(external, { recursive: true, force: true });
    }
  });

  test("moveNote still succeeds when vault root readdir fails during post-move backlink scan (#274)", async () => {
    blockedDirs.set(walkRoot, "EACCES");

    const moved = await fsService.moveNote({ oldPath: "public/Target.md", newPath: "public/Renamed.md" });

    expect(moved.success).toBe(true);
    expect(moved.linkedFrom).toEqual([]);
    expect(moved.backlinkScanIncomplete).toBe(true);
    expect(moved.message).toContain("incomplete");
    expect(JSON.stringify(moved)).not.toContain(vaultPath);
    expect(JSON.stringify(moved)).not.toContain(walkRoot);
  });
});
