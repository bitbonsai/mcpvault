import { test, expect, beforeEach, afterEach, describe, vi } from "vitest";
import { FileSystemService, classifyWriteError, isInsideVault } from "./filesystem.js";
import { PathFilter } from "./pathfilter.js";
import { writeFile, readFile, readdir, mkdir, mkdtemp, rm, symlink } from "fs/promises";
import { join, relative, win32, posix } from "path";
import { tmpdir, homedir } from "os";
import { existsSync, realpathSync } from "fs";

// ESM namespace exports are not configurable, so spyOn cannot reach the
// bindings filesystem.ts already imported. Faults are injected at the
// node:fs/promises boundary and cleared in each test's finally.
const fsFaults = vi.hoisted(() => ({
  rename: undefined as Error | undefined,
  readFile: undefined as Error | undefined,
  writeFile: undefined as Error | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: (...args: Parameters<typeof actual.rename>) => {
      if (fsFaults.rename) throw fsFaults.rename;
      return actual.rename(...args);
    },
    readFile: (...args: any[]) => {
      if (fsFaults.readFile) {
        throw fsFaults.readFile;
      }
      return (actual.readFile as any)(...args);
    },
    writeFile: (...args: any[]) => {
      if (fsFaults.writeFile) {
        throw fsFaults.writeFile;
      }
      return (actual.writeFile as any)(...args);
    },
  };
});

let testVaultPath: string;
let fileSystem: FileSystemService;

beforeEach(async () => {
  testVaultPath = await mkdtemp(join(tmpdir(), "mcpvault-test-"));
  fileSystem = new FileSystemService(testVaultPath);
});

afterEach(async () => {
  try {
    await rm(testVaultPath, { recursive: true });
  } catch {
    // Ignore cleanup errors
  }
});

// ============================================================================
// PATCH TESTS
// ============================================================================

test("patch note with single occurrence", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nThis is the old content.\n\nMore text here.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "old content",
    newString: "new content",
    replaceAll: false
  });

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(1);
  expect(result.message).toContain("Successfully replaced 1 occurrence");

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("new content");
  expect(updatedNote.content).not.toContain("old content");
});

test("patch note with multiple occurrences requires replaceAll", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nrepeat word repeat word repeat";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "repeat",
    newString: "unique",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.matchCount).toBe(3);
  expect(result.message).toContain("Found 3 occurrences");
  expect(result.message).toContain("Use replaceAll=true");
});

test("patch note with replaceAll replaces all occurrences", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nrepeat word repeat word repeat";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "repeat",
    newString: "unique",
    replaceAll: true
  });

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(3);
  expect(result.message).toContain("Successfully replaced 3 occurrences");

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).not.toContain("repeat");
  expect(updatedNote.content.match(/unique/g)?.length).toBe(3);
});

test("patch note fails when string not found", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nSome content here.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "non-existent string",
    newString: "replacement",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.matchCount).toBe(0);
  expect(result.message).toContain("String not found");
});

// ============================================================================
// GET NOTE OUTLINE TESTS
// ============================================================================

describe("getNoteOutline", () => {
  test("returns headings with level, text, and line number", async () => {
    const testPath = "outline-test.md";
    const content = "# Heading 1\n\nSome text.\n\n## Heading 2\n\nMore text.\n\n### Heading 3\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(3);
    expect(headings[0]).toEqual({ level: 1, text: "Heading 1", line: 1 });
    expect(headings[1]).toEqual({ level: 2, text: "Heading 2", line: 5 });
    expect(headings[2]).toEqual({ level: 3, text: "Heading 3", line: 9 });
  });

  test("handles notes that start with a BOM", async () => {
    await writeFile(join(testVaultPath, "bom.md"), "\uFEFF---\n# yaml comment\nstatus: draft\n---\n# Title\n");
    await writeFile(join(testVaultPath, "bom-no-frontmatter.md"), "\uFEFF# First\n\n## Second\n");

    expect(await fileSystem.getNoteOutline("bom.md")).toEqual([{ level: 1, text: "Title", line: 5 }]);
    expect(await fileSystem.getNoteOutline("bom-no-frontmatter.md")).toEqual([
      { level: 1, text: "First", line: 1 },
      { level: 2, text: "Second", line: 3 }
    ]);
  });

  test("returns empty array for note with no headings", async () => {
    const testPath = "no-headings.md";
    await writeFile(join(testVaultPath, testPath), "Just some plain text.\n\nNo headings here.");

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(0);
  });

  test("ignores heading markers inside code blocks and inline text", async () => {
    const testPath = "mixed.md";
    const content = "# Real Heading\n\nText with # not a heading\n\n## Another Real Heading\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("throws on path outside vault", async () => {
    await expect(fileSystem.getNoteOutline("../outside.md")).rejects.toThrow();
  });

  test("ignores heading markers inside fenced code blocks (backtick and tilde fences)", async () => {
    const testPath = "fenced.md";
    const content = [
      "# Real Heading",
      "",
      "```",
      "# not a heading",
      "## also not a heading",
      "```",
      "",
      "~~~",
      "# still not a heading",
      "~~~",
      "",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("a shorter fence run does not close a longer opening fence", async () => {
    const testPath = "fence-mismatched-length.md";
    const content = [
      "# Real Heading",
      "",
      "````",
      "```",
      "# not a heading (still inside the 4-backtick fence)",
      "````",
      "",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("a longer fence run closes a shorter opening fence", async () => {
    const testPath = "fence-longer-closer.md";
    const content = [
      "# Real Heading",
      "```",
      "# not a heading",
      "````",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("a fence marker followed by trailing text (e.g. a language tag) is not a valid closer", async () => {
    const testPath = "fence-trailing-text.md";
    const content = [
      "# Real Heading",
      "```",
      "```json",
      "# not a heading (still inside, the line above had trailing text)",
      "```",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("a closer with only trailing whitespace after the markers still closes the fence", async () => {
    const testPath = "fence-trailing-whitespace.md";
    const content = [
      "# Real Heading",
      "```",
      "# not a heading",
      "```   ",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("ignores heading markers inside a fence indented up to 3 spaces", async () => {
    const testPath = "fence-indented.md";
    const content = [
      "# Real Heading",
      "  ```",
      "  # not a heading",
      "  ```",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("a mismatched fence character (backtick vs tilde) does not close the block", async () => {
    const testPath = "fence-mismatched-char.md";
    const content = [
      "# Real Heading",
      "```",
      "~~~",
      "# not a heading (tilde run doesn't close a backtick fence)",
      "```",
      "## Another Real Heading"
    ].join("\n");
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Real Heading");
    expect(headings[1]?.text).toBe("Another Real Heading");
  });

  test("does not misdetect a YAML comment in frontmatter as a heading (LF)", async () => {
    const testPath = "frontmatter-lf.md";
    const content = "---\ntitle: Test\n# not a heading, a YAML comment\n---\n\n# Real Heading\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(1);
    expect(headings[0]?.text).toBe("Real Heading");
  });

  test("does not misdetect a YAML comment in frontmatter as a heading (CRLF)", async () => {
    const testPath = "frontmatter-crlf.md";
    const content = "---\r\ntitle: Test\r\n# not a heading, a YAML comment\r\n---\r\n\r\n# Real Heading\r\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(1);
    expect(headings[0]?.text).toBe("Real Heading");
  });

  test("recognizes a heading indented by up to 3 spaces", async () => {
    const testPath = "heading-indented.md";
    const content = "# Real Heading\n   ## Indented Heading\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[1]).toMatchObject({ level: 2, text: "Indented Heading" });
  });

  test("does not recognize a heading indented by 4 or more spaces", async () => {
    const testPath = "heading-over-indented.md";
    const content = "# Real Heading\n    ## Not A Heading (4 spaces)\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(1);
    expect(headings[0]?.text).toBe("Real Heading");
  });

  test("an empty heading (bare #, no text) is still returned, with empty text", async () => {
    const testPath = "heading-empty.md";
    const content = "#\n## Real Heading\n### \n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(3);
    expect(headings[0]).toMatchObject({ level: 1, text: "" });
    expect(headings[1]).toMatchObject({ level: 2, text: "Real Heading" });
    expect(headings[2]).toMatchObject({ level: 3, text: "" });
  });

  test("an optional closing sequence of #s is stripped from the heading text", async () => {
    const testPath = "heading-closing-sequence.md";
    const content = "## Heading ##\n### Another #####\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(2);
    expect(headings[0]?.text).toBe("Heading");
    expect(headings[1]?.text).toBe("Another");
  });

  test("a closing-looking # run with no preceding space is kept as literal text", async () => {
    const testPath = "heading-fake-closer.md";
    const content = "# Heading###\n";
    await writeFile(join(testVaultPath, testPath), content);

    const headings = await fileSystem.getNoteOutline(testPath);

    expect(headings).toHaveLength(1);
    expect(headings[0]?.text).toBe("Heading###");
  });
});

// ============================================================================
// READ NOTE LINES TESTS
// ============================================================================

describe("readNoteLines", () => {
  test("reads a specific line range", async () => {
    const testPath = "lines-test.md";
    const content = "line 1\nline 2\nline 3\nline 4\nline 5";
    await writeFile(join(testVaultPath, testPath), content);

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 2, endLine: 4 });

    expect(result).toBe("line 2\nline 3\nline 4");
  });

  test("reads a single line", async () => {
    const testPath = "single-line.md";
    await writeFile(join(testVaultPath, testPath), "line 1\nline 2\nline 3");

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 2, endLine: 2 });

    expect(result).toBe("line 2");
  });

  test("reads from line 1", async () => {
    const testPath = "from-start.md";
    await writeFile(join(testVaultPath, testPath), "first\nsecond\nthird");

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 1, endLine: 2 });

    expect(result).toBe("first\nsecond");
  });

  test("throws on path outside vault", async () => {
    await expect(fileSystem.readNoteLines({ path: "../outside.md", startLine: 1, endLine: 1 })).rejects.toThrow();
  });

  test("clamps startLine below 1 up to line 1, instead of wrapping via negative indexing", async () => {
    const testPath = "clamp-start.md";
    await writeFile(join(testVaultPath, testPath), "first\nsecond\nthird");

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 0, endLine: 2 });

    expect(result).toBe("first\nsecond");
  });

  test("clamps endLine past EOF down to the last line", async () => {
    const testPath = "clamp-end.md";
    await writeFile(join(testVaultPath, testPath), "first\nsecond\nthird");

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 2, endLine: 999 });

    expect(result).toBe("second\nthird");
  });

  test("clamps endLine below startLine up to startLine, returning a single line", async () => {
    const testPath = "clamp-inverted.md";
    await writeFile(join(testVaultPath, testPath), "first\nsecond\nthird");

    const result = await fileSystem.readNoteLines({ path: testPath, startLine: 3, endLine: 1 });

    expect(result).toBe("third");
  });
});

test("patch note with multiline replacement", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\n## Section A\nOld content\nOld lines\n\n## Section B\nOther content";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "## Section A\nOld content\nOld lines",
    newString: "## Section A\nNew content\nNew improved lines",
    replaceAll: false
  });

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(1);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("New content");
  expect(updatedNote.content).toContain("New improved lines");
  expect(updatedNote.content).not.toContain("Old content");
});

test("patch note with frontmatter preserved", async () => {
  const testPath = "test-note.md";
  const content = `---
title: My Note
tags: [test]
---

# Content

Old text here.`;

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Old text here.",
    newString: "New text here.",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.frontmatter.title).toBe("My Note");
  expect(updatedNote.frontmatter.tags).toEqual(["test"]);
  expect(updatedNote.content).toContain("New text here.");
});

test("patch note fails when oldString equals newString", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nSome content";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "same",
    newString: "same",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("must be different");
});

test("patch note fails for filtered paths", async () => {
  const testPath = ".obsidian/config.json";

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "old",
    newString: "new",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("Access denied");
});

test("patch note fails when file doesn't exist", async () => {
  const testPath = "non-existent-note.md";

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "old",
    newString: "new",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("File not found");
});

test("patch note fails with empty oldString", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nSome content.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "",
    newString: "new",
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toMatch(/empty|filled|required/i);
});

test("patch note allows empty newString to delete matched text", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nSome content.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "content",
    newString: "",
    replaceAll: false
  });

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(1);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toBe("# Test Note\n\nSome .");
});

test("patch note fails with undefined newString", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nSome content.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "content",
    newString: undefined as any,
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toMatch(/empty|filled|required/i);

  // Verify the note was NOT corrupted
  const note = await fileSystem.readNote(testPath);
  expect(note.content).not.toContain("undefined");
  expect(note.content).toContain("Some content.");
});

test("patch note fails with null newString", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nSome content.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "content",
    newString: null as any,
    replaceAll: false
  });

  expect(result.success).toBe(false);
  expect(result.message).toMatch(/empty|filled|required/i);

  // Verify the note was NOT corrupted
  const note = await fileSystem.readNote(testPath);
  expect(note.content).not.toContain("null");
  expect(note.content).toContain("Some content.");
});

test("writeNote rejects undefined content", async () => {
  const testPath = "test-note.md";

  await expect(fileSystem.writeNote({
    path: testPath,
    content: undefined as any
  })).rejects.toThrow(/Content is required/);
});

test("writeNote rejects null content", async () => {
  const testPath = "test-note.md";

  await expect(fileSystem.writeNote({
    path: testPath,
    content: null as any
  })).rejects.toThrow(/Content is required/);
});

test("writeNote append with undefined content does not corrupt note", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nOriginal content.";

  await writeFile(join(testVaultPath, testPath), content);

  await expect(fileSystem.writeNote({
    path: testPath,
    content: undefined as any,
    mode: 'append'
  })).rejects.toThrow(/Content is required/);

  // Verify the note was NOT corrupted
  const note = await fileSystem.readNote(testPath);
  expect(note.content).not.toContain("undefined");
  expect(note.content).toContain("Original content.");
});

test("patch note handles regex special characters literally", async () => {
  const testPath = "test-note.md";
  const content = "Price: $10.50 (special)";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "$10.50",
    newString: "$15.75",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("$15.75");
  expect(updatedNote.content).not.toContain("$10.50");
});

test("patch note inserts newString containing $' literally without duplicating tail", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nOld line here.\n\nTail content that must not be duplicated.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Old line here.",
    newString: "It's a bash snippet: echo $'hello'",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("It's a bash snippet: echo $'hello'");
  expect(updatedNote.originalContent.match(/Tail content that must not be duplicated\./g)?.length).toBe(1);
});

test("patch note inserts newString containing $& literally", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nOld line here.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Old line here.",
    newString: "Matched with $& pattern",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("Matched with $& pattern");
  expect(updatedNote.originalContent).not.toContain("Old line here.");
});

test("patch note inserts newString containing $` literally", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nOld line here.\n\nAfter text.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Old line here.",
    newString: "Backtick pattern $` stays literal",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("Backtick pattern $` stays literal");
  expect(updatedNote.originalContent.match(/# Test/g)?.length).toBe(1);
});

test("patch note inserts newString containing $$ literally", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nPrice: TBD";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Price: TBD",
    newString: "Price: $$100",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("Price: $$100");
});

test("patch note with replaceAll inserts $ patterns literally", async () => {
  const testPath = "test-note.md";
  const content = "# Test\n\nTODO item\nTODO item\n\nTail content.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "TODO item",
    newString: "Costs $' and $& and $$",
    replaceAll: true
  });

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(2);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent.match(/Costs \$' and \$& and \$\$/g)?.length).toBe(2);
  expect(updatedNote.originalContent.match(/Tail content\./g)?.length).toBe(1);
});

test("patch note works with fenced code blocks", async () => {
  const testPath = "code-fence-test.md";
  const content = "# Example\n\n```rust\nfn main() {\n    println!(\"hello\");\n}\n```\n";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "println!(\"hello\");",
    newString: "println!(\"hello world\");",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("println!(\"hello world\");");
});

test("patch note works with markdown tables", async () => {
  const testPath = "table-test.md";
  const content = "| Tool | Status |\n|---|---|\n| patch_note | flaky |\n";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "| patch_note | flaky |",
    newString: "| patch_note | stable |",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.originalContent).toContain("| patch_note | stable |");
});

test("patch note preserves tabs and spaces", async () => {
  const testPath = "test-note.md";
  const content = "Line with\ttabs\n  Line with spaces\n\tTabbed line";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "tabs",
    newString: "TABS",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("Line with\tTABS");
  expect(updatedNote.content).toContain("\tTabbed line");
  expect(updatedNote.content).toContain("  Line with spaces");
});

test("patch note is case sensitive", async () => {
  const testPath = "test-note.md";
  const content = "Hello world, hello again";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "hello",
    newString: "hi",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("Hello world");
  expect(updatedNote.content).toContain("hi again");
});

test("patch note handles many replacements efficiently", async () => {
  const testPath = "test-note.md";
  const lines = Array.from({ length: 100 }, (_, i) => `Line ${i}: replace_me`);
  const content = lines.join("\n");

  await writeFile(join(testVaultPath, testPath), content);

  const startTime = Date.now();
  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "replace_me",
    newString: "replaced",
    replaceAll: true
  });
  const duration = Date.now() - startTime;

  expect(result.success).toBe(true);
  expect(result.matchCount).toBe(100);
  expect(duration).toBeLessThan(1000);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).not.toContain("replace_me");
  expect(updatedNote.content.match(/replaced/g)?.length).toBe(100);
});

test("patch note works with path containing spaces", async () => {
  const testPath = "folder name/note with spaces.md";
  const content = "# Test Note\n\nOld content here.";

  await mkdir(join(testVaultPath, "folder name"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "Old content",
    newString: "New content",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const updatedNote = await fileSystem.readNote(testPath);
  expect(updatedNote.content).toContain("New content");
});

// ============================================================================
// DELETE TESTS
// ============================================================================

test("delete note with correct confirmation", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nThis is a test note to be deleted.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(true);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("Successfully deleted");
  expect(result.message).toContain("cannot be undone");
});

test("reject deletion with incorrect confirmation", async () => {
  const testPath = "test-note.md";
  const content = "# Test Note\n\nThis note should not be deleted.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: "wrong-path.md"
  });

  expect(result.success).toBe(false);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("confirmation path does not match");

  const fileStillExists = await fileSystem.exists(testPath);
  expect(fileStillExists).toBe(true);
});

test("handle deletion of non-existent file", async () => {
  const testPath = "non-existent.md";

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(false);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("File not found");
});

test("reject deletion of filtered paths", async () => {
  const testPath = ".obsidian/app.json";

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(false);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("Access denied");
});

test("handle directory deletion attempt", async () => {
  const testPath = "test-directory";

  await mkdir(join(testVaultPath, testPath));

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(false);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("is not a file");
});

test("delete note with local trash mode", async () => {
  const testPath = "trash-test.md";
  const content = "# Trash Test\n\nThis note should be moved to vault trash.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath,
    trashMode: 'local'
  });

  expect(result.success).toBe(true);
  expect(result.message).toContain("vault trash");

  const originalExists = await fileSystem.exists(testPath);
  expect(originalExists).toBe(false);

  // .trash/ is filtered from vault visibility; verify via raw fs
  const trashedContent = await readFile(join(testVaultPath, ".trash/trash-test.md"), "utf-8");
  expect(trashedContent).toBe(content);
});

test("delete note with system trash mode", async () => {
  const testPath = "system-trash-test.md";
  const content = "# System Trash Test\n\nThis note should be moved to system trash.";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath,
    trashMode: 'system'
  });

  expect(result.success).toBe(true);
  expect(result.message).toContain("system trash");

  const originalExists = await fileSystem.exists(testPath);
  expect(originalExists).toBe(false);
});

test("delete note with frontmatter", async () => {
  const testPath = "note-with-frontmatter.md";
  const content = `---
title: Test Note
tags: [test, delete]
---

# Test Note

This note has frontmatter and should be deleted successfully.`;

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(true);
  expect(result.path).toBe(testPath);
  expect(result.message).toContain("Successfully deleted");
});

// ============================================================================
// FRONTMATTER INTEGRATION TESTS
// ============================================================================

test.each([
  { label: "LF frontmatter", content: "---\ntags: [a]\n---\nBody\n", hasFrontmatter: true },
  { label: "CRLF frontmatter", content: "---\r\ntags: [a]\r\n---\r\nBody\r\n", hasFrontmatter: true },
  { label: "empty LF frontmatter", content: "---\n---\nBody", hasFrontmatter: true },
  { label: "empty CRLF frontmatter", content: "---\r\n---\r\nBody", hasFrontmatter: true },
  { label: "plain content", content: "# Note\r\nBody\r\n", hasFrontmatter: false },
  { label: "delimiter inside body", content: "Body\r\n---\r\ntags: [a]\r\n---\r\n", hasFrontmatter: false },
  { label: "four-dash rule", content: "----\r\nBody", hasFrontmatter: false },
  { label: "empty note", content: "", hasFrontmatter: false },
])("getNotesInfo detects $label without changing content", async ({ content, hasFrontmatter }) => {
  const path = "info.md";
  await writeFile(join(testVaultPath, path), content);

  const info = await fileSystem.getNotesInfo([path]);

  expect(info).toHaveLength(1);
  expect(info[0]).toMatchObject({ path, hasFrontmatter, size: Buffer.byteLength(content) });
  expect(await readFile(join(testVaultPath, path), "utf-8")).toBe(content);
});

describe.each(["\n", "\r\n"])("note mutations with %j line endings", (eol) => {
  const body = `# Head${eol}body line${eol}`;

  describe.each(["missing", "empty", "flow tags", "block tags"])("%s frontmatter", (kind) => {
    test.each(["update", "replace", "add tags", "remove tags", "append", "prepend"])(
      "%s preserves line endings and content",
      async (operation) => {
        const path = "line-endings.md";
        const prefix = kind === "missing" ? "" : [
          "---",
          ...(kind === "flow tags" ? ["tags: [a]"] : kind === "block tags" ? ["tags:", "  - a"] : []),
          "---",
          ""
        ].join(eol);
        await writeFile(join(testVaultPath, path), prefix + body);
        let expectedBody = body;
        const expectedTags = kind.endsWith("tags") ? ["a"] : undefined;

        if (operation === "update" || operation === "replace") {
          await fileSystem.updateFrontmatter({
            path,
            frontmatter: { status: "ok" },
            merge: operation === "update"
          });
        } else if (operation === "add tags" || operation === "remove tags") {
          const result = await fileSystem.manageTags({
            path,
            operation: operation === "add tags" ? "add" : "remove",
            tags: [operation === "add tags" ? "b" : "a"]
          });
          expect(result.success).toBe(true);
        } else {
          const content = `new line${eol}`;
          await fileSystem.writeNote({
            path,
            content,
            frontmatter: { status: "ok" },
            mode: operation as "append" | "prepend"
          });
          expectedBody = operation === "append" ? body + content : content + body;
        }

        const raw = await readFile(join(testVaultPath, path), "utf-8");
        const note = await fileSystem.readNote(path);
        expect(note.content).toBe(expectedBody);
        expect(note.frontmatter.tags).toEqual(
          operation === "replace" || operation === "remove tags" ? undefined :
            operation === "add tags" ? [...(expectedTags || []), "b"] : expectedTags
        );
        if (!operation.endsWith("tags")) expect(note.frontmatter.status).toBe("ok");
        expect(raw.replaceAll(eol, "")).not.toMatch(/[\r\n]/);
      }
    );
  });
});

test("write_note with frontmatter", async () => {
  await fileSystem.writeNote({
    path: "test.md",
    content: "This is test content.",
    frontmatter: {
      title: "Test Note",
      tags: ["test", "example"],
      created: "2023-01-01"
    }
  });

  const note = await fileSystem.readNote("test.md");

  expect(note.frontmatter.title).toBe("Test Note");
  expect(note.frontmatter.tags).toEqual(["test", "example"]);
  expect(note.frontmatter.created).toBe("2023-01-01");
  expect(note.content.trim()).toBe("This is test content.");
});

test("write_note with append mode preserves frontmatter", async () => {
  await fileSystem.writeNote({
    path: "append-test.md",
    content: "Original content.",
    frontmatter: { title: "Original", status: "draft" }
  });

  await fileSystem.writeNote({
    path: "append-test.md",
    content: "\nAppended content.",
    frontmatter: { updated: "2023-12-01" },
    mode: "append"
  });

  const note = await fileSystem.readNote("append-test.md");

  expect(note.frontmatter.title).toBe("Original");
  expect(note.frontmatter.status).toBe("draft");
  // Verify raw file preserves plain date format (gray-matter parses unquoted dates as Date objects)
  const rawFile = await readFile(join(testVaultPath, "append-test.md"), "utf-8");
  expect(rawFile).toContain("updated: 2023-12-01");
  expect(rawFile).not.toContain("T00:00:00.000Z");
  expect(note.content.trim()).toBe("Original content.\n\nAppended content.");
});

test("update_frontmatter merges with existing", async () => {
  await fileSystem.writeNote({
    path: "update-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Original Title",
      tags: ["original"],
      status: "draft"
    }
  });

  await fileSystem.updateFrontmatter({
    path: "update-test.md",
    frontmatter: {
      title: "Updated Title",
      priority: "high"
    },
    merge: true
  });

  const note = await fileSystem.readNote("update-test.md");

  expect(note.frontmatter.title).toBe("Updated Title");
  expect(note.frontmatter.tags).toEqual(["original"]);
  expect(note.frontmatter.status).toBe("draft");
  expect(note.frontmatter.priority).toBe("high");
  expect(note.content.trim()).toBe("Test content.");
});

test("update_frontmatter replaces when merge is false", async () => {
  await fileSystem.writeNote({
    path: "replace-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Original Title",
      tags: ["original"],
      status: "draft"
    }
  });

  await fileSystem.updateFrontmatter({
    path: "replace-test.md",
    frontmatter: {
      title: "New Title",
      priority: "high"
    },
    merge: false
  });

  const note = await fileSystem.readNote("replace-test.md");

  expect(note.frontmatter.title).toBe("New Title");
  expect(note.frontmatter.priority).toBe("high");
  expect(note.frontmatter.tags).toBeUndefined();
  expect(note.frontmatter.status).toBeUndefined();
});

test("manage_tags add operation", async () => {
  await fileSystem.writeNote({
    path: "tags-add-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Test",
      tags: ["existing"]
    }
  });

  const result = await fileSystem.manageTags({
    path: "tags-add-test.md",
    operation: "add",
    tags: ["new", "important"]
  });

  expect(result.success).toBe(true);
  expect(result.tags).toEqual(["existing", "new", "important"]);

  const note = await fileSystem.readNote("tags-add-test.md");
  expect(note.frontmatter.tags).toEqual(["existing", "new", "important"]);
});

test("manage_tags remove operation", async () => {
  await fileSystem.writeNote({
    path: "tags-remove-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Test",
      tags: ["keep", "remove1", "remove2"]
    }
  });

  const result = await fileSystem.manageTags({
    path: "tags-remove-test.md",
    operation: "remove",
    tags: ["remove1", "remove2"]
  });

  expect(result.success).toBe(true);
  expect(result.tags).toEqual(["keep"]);

  const note = await fileSystem.readNote("tags-remove-test.md");
  expect(note.frontmatter.tags).toEqual(["keep"]);
});

test("manage_tags list operation", async () => {
  await fileSystem.writeNote({
    path: "tags-list-test.md",
    content: "Test content with #inline-tag.",
    frontmatter: {
      title: "Test",
      tags: ["frontmatter-tag"]
    }
  });

  const result = await fileSystem.manageTags({
    path: "tags-list-test.md",
    operation: "list"
  });

  expect(result.success).toBe(true);
  expect(result.tags).toContain("frontmatter-tag");
  expect(result.tags).toContain("inline-tag");
});

test("manage_tags removes tags array when empty", async () => {
  await fileSystem.writeNote({
    path: "tags-empty-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Test",
      tags: ["remove-me"]
    }
  });

  await fileSystem.manageTags({
    path: "tags-empty-test.md",
    operation: "remove",
    tags: ["remove-me"]
  });

  const note = await fileSystem.readNote("tags-empty-test.md");
  expect(note.frontmatter.tags).toBeUndefined();
  expect(note.frontmatter.title).toBe("Test");
});

test("frontmatter validation with invalid data", async () => {
  await expect(fileSystem.writeNote({
    path: "invalid-test.md",
    content: "Test content.",
    frontmatter: {
      title: "Test",
      invalidFunction: () => "not allowed"
    }
  })).rejects.toThrow(/Invalid frontmatter/);
});

test("listDirectory includes non-note files but readNote still blocks them", async () => {
  const imagePath = "assets/diagram.png";
  await mkdir(join(testVaultPath, "assets"), { recursive: true });
  await writeFile(join(testVaultPath, imagePath), "fake-png-content");

  const listing = await fileSystem.listDirectory("assets");
  expect(listing.files).toContain("diagram.png");

  await expect(fileSystem.readNote(imagePath)).rejects.toThrow(/Access denied/);
});

// ============================================================================
// NON-EXISTENT VAULT TESTS
// ============================================================================

test("read from non-existent vault throws error", async () => {
  const nonExistentFs = new FileSystemService("/non/existent/vault/path");

  await expect(nonExistentFs.readNote("test.md"))
    .rejects.toThrow(/File not found|ENOENT/);
});

test("write to non-existent vault creates directories", async () => {
  const tempVault = await mkdtemp(join(tmpdir(), "mcpvault-new-vault-"));
  const newFs = new FileSystemService(tempVault);

  try {
    await newFs.writeNote({
      path: "new-folder/nested/note.md",
      content: "Test content"
    });

    const note = await newFs.readNote("new-folder/nested/note.md");
    expect(note.content).toContain("Test content");
  } finally {
    await rm(tempVault, { recursive: true });
  }
});

test("list directory in non-existent vault", async () => {
  const nonExistentFs = new FileSystemService("/non/existent/vault/path");

  await expect(nonExistentFs.listDirectory("/"))
    .rejects.toThrow();
});

// ============================================================================
// PATH TRAVERSAL WITH SPECIAL CHARACTERS
// ============================================================================

test("path traversal attempt with encoded dots blocked", async () => {
  // "%2F" is not a separator, so this is one dot-prefixed name inside the
  // vault. The hidden-path rule blocks it.
  await expect(fileSystem.readNote("..%2F..%2Fetc%2Fpasswd"))
    .rejects.toThrow(/Access denied/);
});

test("path traversal with .. is blocked", async () => {
  await expect(fileSystem.readNote("../outside.md"))
    .rejects.toThrow(/Path traversal not allowed/);
});

test("path traversal with nested .. is blocked", async () => {
  await expect(fileSystem.readNote("folder/../../outside.md"))
    .rejects.toThrow(/Path traversal not allowed/);
});

// ============================================================================
// DEFENSIVE VAULT-PREFIX STRIPPING
// ============================================================================

test("path containing vault prefix is resolved correctly", async () => {
  const testPath = "wiki/note.md";
  const content = "# Note\n\nSome content here.";

  await mkdir(join(testVaultPath, "wiki"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  // Simulate a client passing an absolute path that includes the vault prefix.
  // Use the resolved vault path (realpathSync) since that's what FileSystemService stores.
  const resolvedVaultPath = fileSystem.getVaultPath();
  const absolutePath = resolvedVaultPath + "/" + testPath;
  const note = await fileSystem.readNote(absolutePath);

  expect(note.content).toContain("Some content here.");
});

test("path containing vault prefix without trailing slash is resolved correctly", async () => {
  const content = "# Root Note\n\nRoot content.";
  await writeFile(join(testVaultPath, "root-note.md"), content);

  const resolvedVaultPath = fileSystem.getVaultPath();
  const absolutePath = resolvedVaultPath + "/root-note.md";
  const note = await fileSystem.readNote(absolutePath);

  expect(note.content).toContain("Root content.");
});

describe("vault opened through a symlink", () => {
  let realVault: string;
  let linkedVault: string;
  let linkedFs: FileSystemService;

  beforeEach(async () => {
    realVault = join(testVaultPath, "real-vault");
    linkedVault = join(testVaultPath, "linked-vault");
    await mkdir(join(realVault, "wiki"), { recursive: true });
    await writeFile(join(realVault, "wiki/note.md"), "# Note\n\nLinked content.");
    await symlink(realVault, linkedVault);
    linkedFs = new FileSystemService(linkedVault);
  });

  test("reads an absolute path built from the symlinked vault path", async () => {
    const note = await linkedFs.readNote(linkedVault + "/wiki/note.md");
    expect(note.content).toContain("Linked content.");
  });

  test("writes an absolute path built from the symlinked vault path in place", async () => {
    await linkedFs.writeNote({ path: linkedVault + "/wiki/new.md", content: "# New" });

    expect(await readFile(join(realVault, "wiki/new.md"), "utf-8")).toContain("# New");
    // An unrecognized prefix turns the absolute path into a relative one and
    // nests it inside the vault.
    expect(await readdir(realVault)).toEqual(["wiki"]);
  });

  test("still accepts the real vault path", async () => {
    const note = await linkedFs.readNote(linkedFs.getVaultPath() + "/wiki/note.md");
    expect(note.content).toContain("Linked content.");
  });
});

test("path with tilde vault prefix is resolved correctly", async () => {
  const resolvedVaultPath = fileSystem.getVaultPath();
  const home = homedir();

  // Only run this test if the vault path is under the home directory
  if (!resolvedVaultPath.startsWith(home)) {
    return;
  }

  const content = "# Tilde Note\n\nTilde content.";
  await writeFile(join(testVaultPath, "tilde-note.md"), content);

  // Construct a ~/... path to the file
  const relativeToHome = relative(home, resolvedVaultPath);
  const tildePath = "~/" + relativeToHome + "/tilde-note.md";
  const note = await fileSystem.readNote(tildePath);

  expect(note.content).toContain("Tilde content.");
});

// ============================================================================
// SYMLINK SECURITY
// ============================================================================

test("symlink to file outside vault is blocked", async () => {
  const outsideDir = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  const outsideFile = join(outsideDir, "secret.txt");
  await writeFile(outsideFile, "SECRET DATA");

  try {
    await symlink(outsideFile, join(testVaultPath, "evil-link.md"));
    await expect(fileSystem.readNote("evil-link.md"))
      .rejects.toThrow(/Symlink target is outside vault/);
  } finally {
    await rm(outsideDir, { recursive: true });
  }
});

test("dangling file symlink cannot create a file outside the vault", async () => {
  const outside = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  const target = join(outside, "new.md");
  await symlink(target, join(testVaultPath, "link.md"));
  await writeFile(join(testVaultPath, "source.md"), "keep");
  try {
    await expect(fileSystem.writeNote({ path: "link.md", content: "escape" }))
      .rejects.toThrow(/Cannot resolve symlink/);
    await expect(fileSystem.moveNote({ oldPath: "source.md", newPath: "link.md", overwrite: true }))
      .rejects.toThrow(/Cannot resolve symlink/);
    await expect(fileSystem.moveFile({
      oldPath: "source.md", newPath: "link.md", overwrite: true,
      confirmOldPath: "source.md", confirmNewPath: "link.md"
    })).rejects.toThrow(/Cannot resolve symlink/);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(testVaultPath, "source.md"), "utf8")).toBe("keep");
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("missing parents below an outside symlink cannot bypass the vault boundary", async () => {
  const outside = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  await symlink(outside, join(testVaultPath, "linked"));
  await writeFile(join(testVaultPath, "source.md"), "keep");
  const newPath = "linked/new/deeper/note.md";
  try {
    await expect(fileSystem.writeNote({ path: newPath, content: "escape" }))
      .rejects.toThrow(/Symlink target is outside vault/);
    await expect(fileSystem.moveNote({ oldPath: "source.md", newPath }))
      .rejects.toThrow(/Symlink target is outside vault/);
    await expect(fileSystem.moveFile({
      oldPath: "source.md", newPath,
      confirmOldPath: "source.md", confirmNewPath: newPath
    })).rejects.toThrow(/Symlink target is outside vault/);
    await expect(readFile(join(outside, "new/deeper/note.md"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await fileSystem.exists("source.md")).toBe(true);
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("missing parents below a dangling directory symlink are rejected", async () => {
  const outside = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  await symlink(join(outside, "absent"), join(testVaultPath, "linked"));
  try {
    await expect(fileSystem.writeNote({ path: "linked/new/note.md", content: "escape" }))
      .rejects.toThrow(/Cannot resolve symlink/);
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("new nested paths through in-vault directory symlinks remain writable", async () => {
  await mkdir(join(testVaultPath, "real"));
  await symlink(join(testVaultPath, "real"), join(testVaultPath, "linked"));
  await fileSystem.writeNote({ path: "linked/new/deeper/note.md", content: "inside" });
  expect(await readFile(join(testVaultPath, "real/new/deeper/note.md"), "utf8")).toBe("inside");
});

test("symlink to file inside vault works", async () => {
  const content = "# Real Note\n\nThis is inside the vault.";
  await mkdir(join(testVaultPath, "deep"), { recursive: true });
  await writeFile(join(testVaultPath, "deep/real-note.md"), content);
  await symlink(join(testVaultPath, "deep/real-note.md"), join(testVaultPath, "shortcut.md"));

  const note = await fileSystem.readNote("shortcut.md");
  expect(note.content).toContain("This is inside the vault.");
});

test("symlink to directory outside vault is skipped in listDirectory", async () => {
  const outsideDir = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  await writeFile(join(outsideDir, "secret.txt"), "SECRET");

  try {
    await symlink(outsideDir, join(testVaultPath, "evil-dir"));
    const listing = await fileSystem.listDirectory("");
    expect(listing.directories).not.toContain("evil-dir");
    expect(listing.files).not.toContain("evil-dir");
  } finally {
    await rm(outsideDir, { recursive: true });
  }
});

test("symlink to directory inside vault is listed", async () => {
  await mkdir(join(testVaultPath, "real-folder"), { recursive: true });
  await writeFile(join(testVaultPath, "real-folder/note.md"), "# Note");
  await symlink(join(testVaultPath, "real-folder"), join(testVaultPath, "linked-folder"));

  const listing = await fileSystem.listDirectory("");
  expect(listing.directories).toContain("linked-folder");
});

test("broken symlink is handled gracefully", async () => {
  await symlink("/nonexistent/path/file.md", join(testVaultPath, "broken-link.md"));

  await expect(fileSystem.readNote("broken-link.md"))
    .rejects.toThrow(/Cannot resolve symlink/);
});

test("symlinked file outside vault is skipped in listDirectory", async () => {
  const outsideDir = await mkdtemp(join(tmpdir(), "mcpvault-outside-"));
  const outsideFile = join(outsideDir, "secret.txt");
  await writeFile(outsideFile, "SECRET");

  try {
    await symlink(outsideFile, join(testVaultPath, "evil-file-link.md"));
    const listing = await fileSystem.listDirectory("");
    expect(listing.files).not.toContain("evil-file-link.md");
  } finally {
    await rm(outsideDir, { recursive: true });
  }
});

// ============================================================================
// SYMLINK INTO RESTRICTED PATHS / EXTENSIONLESS FILES
// ============================================================================

async function refused(op: Promise<{ success: boolean }>): Promise<void> {
  const result = await op.catch((error: Error) => ({ success: false, error }));
  expect(result.success).toBe(false);
}

describe("in-vault symlink into a restricted directory", () => {
  beforeEach(async () => {
    await mkdir(join(testVaultPath, ".git"), { recursive: true });
    await writeFile(join(testVaultPath, ".git/config"), "SECRET");
    await writeFile(join(testVaultPath, ".git/HEAD.md"), "head");
    await symlink(join(testVaultPath, ".git"), join(testVaultPath, "gitlink"));
  });

  test("read_note through the alias is denied", async () => {
    await expect(fileSystem.readNote("gitlink/config")).rejects.toThrow(/restricted/);
    await expect(fileSystem.readNote("gitlink/HEAD.md")).rejects.toThrow(/restricted/);
  });

  test("list_directory of the alias is denied and the alias is hidden", async () => {
    await expect(fileSystem.listDirectory("gitlink")).rejects.toThrow(/restricted/);
    const root = await fileSystem.listDirectory("");
    expect(root.directories).not.toContain("gitlink");
    expect(root.files).not.toContain("gitlink");
  });

  test("delete_note through the alias is denied", async () => {
    await refused(fileSystem.deleteNote({ path: "gitlink/HEAD.md", confirmPath: "gitlink/HEAD.md" }));
    expect(await readFile(join(testVaultPath, ".git/HEAD.md"), "utf8")).toBe("head");
  });

  test("move_note and move_file out of or into the alias are denied", async () => {
    await writeFile(join(testVaultPath, "note.md"), "note");
    await refused(fileSystem.moveNote({ oldPath: "gitlink/HEAD.md", newPath: "stolen.md" }));
    await refused(fileSystem.moveNote({ oldPath: "note.md", newPath: "gitlink/planted.md" }));
    await refused(fileSystem.moveFile({
      oldPath: "gitlink/config", newPath: "stolen",
      confirmOldPath: "gitlink/config", confirmNewPath: "stolen"
    }));
    expect(await readFile(join(testVaultPath, ".git/HEAD.md"), "utf8")).toBe("head");
    expect(await readFile(join(testVaultPath, ".git/config"), "utf8")).toBe("SECRET");
    expect(await readFile(join(testVaultPath, "note.md"), "utf8")).toBe("note");
  });

  test("write_note through the alias is denied", async () => {
    await expect(fileSystem.writeNote({ path: "gitlink/new.md", content: "x" })).rejects.toThrow(/restricted/);
    await expect(readFile(join(testVaultPath, ".git/new.md"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("a symlink to a normal notes folder still works", async () => {
    await mkdir(join(testVaultPath, "notes"));
    await writeFile(join(testVaultPath, "notes/a.md"), "# A");
    await symlink(join(testVaultPath, "notes"), join(testVaultPath, "notes-link"));
    expect((await fileSystem.listDirectory("")).directories).toContain("notes-link");
    expect((await fileSystem.listDirectory("notes-link")).files).toEqual(["a.md"]);
    expect((await fileSystem.readNote("notes-link/a.md")).content).toContain("# A");
  });
});

describe("getNotesInfo reports failed paths (#290)", () => {
  test("missing path returns a File not found entry", async () => {
    expect(await fileSystem.getNotesInfo(["does-not-exist.md"])).toEqual([
      { path: "does-not-exist.md", error: "File not found: does-not-exist.md" },
    ]);
  });

  test("denied path returns an Access denied entry", async () => {
    await mkdir(join(testVaultPath, "wip/.hidden"), { recursive: true });
    await writeFile(join(testVaultPath, "wip/.hidden/note.md"), "secret");
    const info = await fileSystem.getNotesInfo(["wip/.hidden/note.md"]);
    expect(info).toEqual([
      { path: "wip/.hidden/note.md", error: expect.stringMatching(/^Access denied/) },
    ]);
  });

  test("mixed batch keeps request order and success fields unchanged", async () => {
    await writeFile(join(testVaultPath, "exists.md"), "---\ntitle: x\n---\nbody");
    const info = await fileSystem.getNotesInfo(["exists.md", "does-not-exist.md", "wip/.hidden/note.md"]);
    expect(info).toHaveLength(3);
    expect(Object.keys(info[0]!).sort()).toEqual(["hasFrontmatter", "modified", "obsidianUri", "path", "size"]);
    expect(info[0]).toMatchObject({ path: "exists.md", hasFrontmatter: true });
    expect(info[1]).toEqual({ path: "does-not-exist.md", error: "File not found: does-not-exist.md" });
    expect(info[2]).toEqual({ path: "wip/.hidden/note.md", error: expect.stringMatching(/^Access denied/) });
  });
});

describe("extensionless files are not notes", () => {
  beforeEach(async () => {
    await writeFile(join(testVaultPath, "LICENSE"), "license text");
    await writeFile(join(testVaultPath, "Makefile"), "all:");
  });

  test("read_note, read_note_lines and get_note_outline reject them", async () => {
    await expect(fileSystem.readNote("LICENSE")).rejects.toThrow(/Access denied/);
    await expect(fileSystem.readNoteLines({ path: "LICENSE", startLine: 1, endLine: 1 })).rejects.toThrow(/Access denied/);
    await expect(fileSystem.getNoteOutline("Makefile")).rejects.toThrow(/Access denied/);
    const batch = await fileSystem.readMultipleNotes({ paths: ["LICENSE"] });
    expect(batch.successful).toEqual([]);
    expect(await fileSystem.getNotesInfo(["LICENSE"])).toEqual([
      { path: "LICENSE", error: expect.stringMatching(/Access denied/) },
    ]);
  });

  test("write_note, patch_note, update_frontmatter and manage_tags reject them", async () => {
    await expect(fileSystem.writeNote({ path: "LICENSE", content: "x" })).rejects.toThrow(/Access denied/);
    await expect(fileSystem.writeNote({ path: "noext", content: "x" })).rejects.toThrow(/Access denied/);
    expect((await fileSystem.patchNote({ path: "LICENSE", oldString: "license", newString: "x" })).success).toBe(false);
    await expect(fileSystem.updateFrontmatter({ path: "LICENSE", frontmatter: { a: 1 } })).rejects.toThrow(/Access denied/);
    expect((await fileSystem.manageTags({ path: "LICENSE", operation: "add", tags: ["x"] })).success).toBe(false);
    expect(await readFile(join(testVaultPath, "LICENSE"), "utf8")).toBe("license text");
    await expect(readFile(join(testVaultPath, "noext"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("delete_note and move_note reject them", async () => {
    await refused(fileSystem.deleteNote({ path: "LICENSE", confirmPath: "LICENSE" }));
    await refused(fileSystem.moveNote({ oldPath: "Makefile", newPath: "moved.md" }));
    await writeFile(join(testVaultPath, "note.md"), "note");
    await refused(fileSystem.moveNote({ oldPath: "note.md", newPath: "noext" }));
    expect(await readFile(join(testVaultPath, "LICENSE"), "utf8")).toBe("license text");
    expect(await readFile(join(testVaultPath, "Makefile"), "utf8")).toBe("all:");
    expect(await readFile(join(testVaultPath, "note.md"), "utf8")).toBe("note");
  });

  test("folders keep working: listing, directory errors, move_file", async () => {
    await mkdir(join(testVaultPath, "folder"));
    await writeFile(join(testVaultPath, "folder/a.md"), "a");
    expect((await fileSystem.listDirectory("")).files).toEqual(expect.arrayContaining(["LICENSE", "Makefile"]));
    expect((await fileSystem.listDirectory("folder")).files).toEqual(["a.md"]);
    expect(await fileSystem.isDirectory("folder")).toBe(true);
    await expect(fileSystem.readNote("folder")).rejects.toThrow(/Cannot read directory/);
    expect((await fileSystem.deleteNote({ path: "folder", confirmPath: "folder" })).message).toContain("is not a file");
    expect((await fileSystem.moveNote({ oldPath: "folder", newPath: "x.md" })).message).toContain("Source path is a directory");
    const moved = await fileSystem.moveFile({
      oldPath: "LICENSE", newPath: "folder/LICENSE",
      confirmOldPath: "LICENSE", confirmNewPath: "folder/LICENSE"
    });
    expect(moved.success).toBe(true);
  });
});

test("write to new file in vault works (no symlink, ENOENT path)", async () => {
  await fileSystem.writeNote({ path: "brand-new.md", content: "# New Note" });
  const note = await fileSystem.readNote("brand-new.md");
  expect(note.content).toContain("New Note");
});

test("path with regex special chars is treated literally", async () => {
  const testPath = "folder (copy)/note [1].md";
  const content = "# Test with special chars";

  await mkdir(join(testVaultPath, "folder (copy)"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("Test with special chars");
});

test("path with dollar sign works", async () => {
  const testPath = "$special/price$100.md";
  const content = "# Price note";

  await mkdir(join(testVaultPath, "$special"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("Price note");
});

test("path with plus sign works", async () => {
  const testPath = "C++/notes.md";
  const content = "# C++ notes";

  await mkdir(join(testVaultPath, "C++"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("C++ notes");
});

test("path with pipe character works", async () => {
  const testPath = "choice|option.md";
  const content = "# Choice note";

  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("Choice note");
});

test("delete note with special chars in path", async () => {
  const testPath = "folder (archive)/note [old].md";
  const content = "# Old note";

  await mkdir(join(testVaultPath, "folder (archive)"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.deleteNote({
    path: testPath,
    confirmPath: testPath
  });

  expect(result.success).toBe(true);
});

test("move note with special chars in both paths", async () => {
  const oldPath = "source (1)/note [a].md";
  const newPath = "dest (2)/note [b].md";
  const content = "# Moving note";

  await mkdir(join(testVaultPath, "source (1)"), { recursive: true });
  await mkdir(join(testVaultPath, "dest (2)"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), content);

  const result = await fileSystem.moveNote({
    oldPath,
    newPath
  });

  expect(result.success).toBe(true);

  const note = await fileSystem.readNote(newPath);
  expect(note.content).toContain("Moving note");
});

test("move note preserves raw frontmatter when the destination parent is missing", async () => {
  const oldPath = "A/note.md";
  const newPath = "B/note.md";
  const content = "---\ntitle: \"Quoted: Title\"\ntags:\n  - alpha\n  - beta\n---\n\n# Heading\n\nBody with  trailing spaces  \n";

  await mkdir(join(testVaultPath, "A"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), content);

  const result = await fileSystem.moveNote({ oldPath, newPath });

  expect(result.success).toBe(true);
  expect(await readFile(join(testVaultPath, newPath), "utf-8")).toBe(content);
  await expect(readFile(join(testVaultPath, oldPath))).rejects.toMatchObject({ code: "ENOENT" });
});

test("move note rejects a directory source without creating the destination", async () => {
  await mkdir(join(testVaultPath, "notes"), { recursive: true });
  await mkdir(join(testVaultPath, "note.md", "nested"), { recursive: true });
  await writeFile(join(testVaultPath, "note.md/nested/child.md"), "inside");

  const directory = await fileSystem.moveNote({
    oldPath: "notes",
    newPath: "created/out.md"
  });
  expect(directory.success).toBe(false);
  expect(directory.message).toBe("Source path is a directory: notes. Please provide a file path.");
  expect(await fileSystem.exists("created")).toBe(false);

  const namedLikeNote = await fileSystem.moveNote({
    oldPath: "note.md",
    newPath: "created/out.md"
  });
  expect(namedLikeNote.success).toBe(false);
  expect(namedLikeNote.message).toBe("Source path is a directory: note.md. Please provide a file path.");
  expect(await fileSystem.exists("created")).toBe(false);
  expect(await readFile(join(testVaultPath, "note.md/nested/child.md"), "utf-8")).toBe("inside");
});

test("move note rejects directory destinations without suggesting overwrite", async () => {
  const source = "source-bytes";
  await writeFile(join(testVaultPath, "source.md"), source);
  await mkdir(join(testVaultPath, "empty-dir"));
  await mkdir(join(testVaultPath, "folder.md/nested"), { recursive: true });
  await writeFile(join(testVaultPath, "folder.md/nested/child.md"), "child-bytes");

  for (const newPath of ["empty-dir", "folder.md"]) {
    for (const overwrite of [false, true]) {
      const result = await fileSystem.moveNote({
        oldPath: "source.md",
        newPath,
        overwrite
      });
      expect(result.success).toBe(false);
      expect(result.message).toBe(`Target path is a directory: ${newPath}. Please provide a file path.`);
      expect(result.message).not.toContain("overwrite");
    }
  }

  expect(await readFile(join(testVaultPath, "source.md"), "utf-8")).toBe(source);
  expect(await fileSystem.listDirectory("empty-dir")).toEqual({ files: [], directories: [] });
  expect(await readFile(join(testVaultPath, "folder.md/nested/child.md"), "utf-8")).toBe("child-bytes");
});

test("move note rejects the same resolved path without deleting content", async () => {
  const content = "---\ntitle: Keep\n---\n\nKeep body\n";
  await mkdir(join(testVaultPath, "notes"));
  await writeFile(join(testVaultPath, "notes/keep.md"), content);

  for (const newPath of ["notes/keep.md", "notes/./keep.md", "notes/../notes/keep.md"]) {
    for (const overwrite of [false, true]) {
      const result = await fileSystem.moveNote({ oldPath: "notes/keep.md", newPath, overwrite });
      expect(result.success).toBe(false);
      expect(result.message).toContain("Source and target paths are the same");
      expect(await readFile(join(testVaultPath, "notes/keep.md"), "utf8")).toBe(content);
    }
  }
});

test("move note keeps regular-file collision behavior", async () => {
  await writeFile(join(testVaultPath, "source.md"), "source-bytes");
  await writeFile(join(testVaultPath, "target.md"), "target-bytes");

  const blocked = await fileSystem.moveNote({
    oldPath: "source.md",
    newPath: "target.md",
    overwrite: false
  });
  expect(blocked.success).toBe(false);
  expect(blocked.message).toBe("Target file already exists: target.md. Use overwrite=true to replace it.");
  expect(await readFile(join(testVaultPath, "source.md"), "utf-8")).toBe("source-bytes");
  expect(await readFile(join(testVaultPath, "target.md"), "utf-8")).toBe("target-bytes");

  const replaced = await fileSystem.moveNote({
    oldPath: "source.md",
    newPath: "target.md",
    overwrite: true
  });
  expect(replaced.success).toBe(true);
  expect(await readFile(join(testVaultPath, "target.md"), "utf-8")).toBe("source-bytes");
  await expect(readFile(join(testVaultPath, "source.md"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("move note reports a missing source with the existing message", async () => {
  const result = await fileSystem.moveNote({
    oldPath: "missing.md",
    newPath: "dest/missing.md"
  });

  expect(result.success).toBe(false);
  expect(result.message).toBe("Source file not found: missing.md. Use list_directory to see available files.");
  expect(await fileSystem.exists("dest")).toBe(false);
});

test("move note classifies EISDIR from read and write without unlinking the source", async () => {
  const source = "source-bytes";
  await writeFile(join(testVaultPath, "source.md"), source);
  const eisdir = Object.assign(new Error("EISDIR: illegal operation on a directory, open"), { code: "EISDIR" });

  fsFaults.readFile = eisdir;
  try {
    const result = await fileSystem.moveNote({
      oldPath: "source.md",
      newPath: "dest/note.md"
    });
    expect(result.success).toBe(false);
    expect(result.message).toBe("Source path is a directory: source.md. Please provide a file path.");
    expect(result.message).not.toContain("overwrite");
  } finally {
    fsFaults.readFile = undefined;
  }
  expect(await readFile(join(testVaultPath, "source.md"), "utf-8")).toBe(source);
  expect(await fileSystem.exists("dest")).toBe(false);

  for (const overwrite of [false, true]) {
    fsFaults.writeFile = eisdir;
    try {
      const result = await fileSystem.moveNote({
        oldPath: "source.md",
        newPath: "dest/note.md",
        overwrite
      });
      expect(result.success).toBe(false);
      expect(result.message).toBe("Target path is a directory: dest/note.md. Please provide a file path.");
      expect(result.message).not.toContain("overwrite");
    } finally {
      fsFaults.writeFile = undefined;
    }
  }
  expect(await readFile(join(testVaultPath, "source.md"), "utf-8")).toBe(source);
});

test("move note classifies directory write failures without masking permission errors", async () => {
  await writeFile(join(testVaultPath, "source.md"), "keep");
  await mkdir(join(testVaultPath, "target"));

  for (const code of ["EEXIST", "EPERM", "EACCES"]) {
    fsFaults.writeFile = Object.assign(new Error(`${code}: write failed`), { code });
    try {
      const directory = await fileSystem.moveNote({ oldPath: "source.md", newPath: "target", overwrite: true });
      expect(directory.message).toBe("Target path is a directory: target. Please provide a file path.");
      expect(directory.success).toBe(false);

      const missing = await fileSystem.moveNote({ oldPath: "source.md", newPath: "missing.md" });
      expect(missing.success).toBe(false);
      expect(missing.message).not.toContain("is a directory");
      if (code !== "EEXIST") {
        expect(missing.message).toBe(`Failed to move note: ${code}: write failed`);
      }
    } finally {
      fsFaults.writeFile = undefined;
    }
  }
  expect(await readFile(join(testVaultPath, "source.md"), "utf8")).toBe("keep");
});

test("move note keeps unrelated I/O errors from being classified as directories", async () => {
  const source = "source-bytes";
  await writeFile(join(testVaultPath, "source.md"), source);
  const eio = Object.assign(
    new Error("directory scan hit a transient input/output error"),
    { code: "EIO" }
  );
  fsFaults.readFile = eio;
  try {
    const result = await fileSystem.moveNote({
      oldPath: "source.md",
      newPath: "dest/note.md"
    });
    expect(result.success).toBe(false);
    expect(result.message).toBe(
      "Failed to move note: directory scan hit a transient input/output error"
    );
    expect(result.message).not.toContain("Please provide a file path");
  } finally {
    fsFaults.readFile = undefined;
  }
  expect(await readFile(join(testVaultPath, "source.md"), "utf-8")).toBe(source);
  expect(await fileSystem.exists("dest")).toBe(false);
});

test("move note rejects restricted paths and traversal before moving files", async () => {
  await mkdir(join(testVaultPath, ".obsidian"), { recursive: true });
  await writeFile(join(testVaultPath, ".obsidian/secret.md"), "secret");
  await writeFile(join(testVaultPath, "visible.md"), "visible");

  const fromObsidian = await fileSystem.moveNote({
    oldPath: ".obsidian/secret.md",
    newPath: "stolen.md"
  });
  expect(fromObsidian.success).toBe(false);
  expect(fromObsidian.message).toContain("Access denied: .obsidian/secret.md");
  expect(await readFile(join(testVaultPath, ".obsidian/secret.md"), "utf-8")).toBe("secret");
  expect(await fileSystem.exists("stolen.md")).toBe(false);

  const toGit = await fileSystem.moveNote({
    oldPath: "visible.md",
    newPath: ".git/visible.md"
  });
  expect(toGit.success).toBe(false);
  expect(toGit.message).toContain("Access denied: .git/visible.md");
  expect(await readFile(join(testVaultPath, "visible.md"), "utf-8")).toBe("visible");

  await expect(fileSystem.moveNote({
    oldPath: "../outside.md",
    newPath: "inside.md"
  })).rejects.toThrow(/Path traversal not allowed/);

  await expect(fileSystem.moveNote({
    oldPath: "visible.md",
    newPath: "../outside.md"
  })).rejects.toThrow(/Path traversal not allowed/);
  expect(await readFile(join(testVaultPath, "visible.md"), "utf-8")).toBe("visible");
});

test("move_file moves binary files without corruption", async () => {
  const oldPath = "attachments/original image.png";
  const newPath = "assets/original image.png";
  const binaryContent = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10, 0x42]);

  await mkdir(join(testVaultPath, "attachments"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), binaryContent);

  const result = await fileSystem.moveFile({
    oldPath,
    newPath,
    confirmOldPath: oldPath,
    confirmNewPath: newPath
  });
  expect(result.success).toBe(true);

  const moved = await readFile(join(testVaultPath, newPath));
  expect(Buffer.compare(moved, binaryContent)).toBe(0);

  await expect(readFile(join(testVaultPath, oldPath))).rejects.toMatchObject({ code: "ENOENT" });
});

test("move_file respects overwrite=false", async () => {
  const oldPath = "attachments/image.png";
  const newPath = "assets/image.png";

  await mkdir(join(testVaultPath, "attachments"), { recursive: true });
  await mkdir(join(testVaultPath, "assets"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), Buffer.from([0x01, 0x02, 0x03]));
  await writeFile(join(testVaultPath, newPath), Buffer.from([0xaa, 0xbb]));

  const result = await fileSystem.moveFile({
    oldPath,
    newPath,
    confirmOldPath: oldPath,
    confirmNewPath: newPath,
    overwrite: false
  });
  expect(result.success).toBe(false);
  expect(result.message).toContain("Target file already exists");
});

test("move_file overwrites existing file when overwrite=true", async () => {
  const oldPath = "attachments/image.png";
  const newPath = "assets/image.png";
  const replacement = Buffer.from([0xde, 0xad, 0xbe, 0xef]);

  await mkdir(join(testVaultPath, "attachments"), { recursive: true });
  await mkdir(join(testVaultPath, "assets"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), replacement);
  await writeFile(join(testVaultPath, newPath), Buffer.from([0x00]));

  const result = await fileSystem.moveFile({
    oldPath,
    newPath,
    confirmOldPath: oldPath,
    confirmNewPath: newPath,
    overwrite: true
  });
  expect(result.success).toBe(true);

  const moved = await readFile(join(testVaultPath, newPath));
  expect(Buffer.compare(moved, replacement)).toBe(0);
});

test("move_file rejects directory sources", async () => {
  await mkdir(join(testVaultPath, "attachments/folder"), { recursive: true });

  const result = await fileSystem.moveFile({
    oldPath: "attachments/folder",
    newPath: "assets/folder",
    confirmOldPath: "attachments/folder",
    confirmNewPath: "assets/folder"
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("supports files only");
});

test("move_file blocks restricted system paths", async () => {
  const result = await fileSystem.moveFile({
    oldPath: ".obsidian/plugins/data.json",
    newPath: "assets/data.json",
    confirmOldPath: ".obsidian/plugins/data.json",
    confirmNewPath: "assets/data.json"
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("Access denied");
});

test("move_file requires matching confirmation paths", async () => {
  const oldPath = "attachments/check.png";
  const newPath = "assets/check.png";

  await mkdir(join(testVaultPath, "attachments"), { recursive: true });
  await writeFile(join(testVaultPath, oldPath), Buffer.from([0x11, 0x22]));

  const result = await fileSystem.moveFile({
    oldPath,
    newPath,
    confirmOldPath: "attachments/other.png",
    confirmNewPath: newPath
  });

  expect(result.success).toBe(false);
  expect(result.message).toContain("confirmation paths do not match");

  const stillExists = await readFile(join(testVaultPath, oldPath));
  expect(Buffer.compare(stillExists, Buffer.from([0x11, 0x22]))).toBe(0);
});

test("patch note with regex special chars in oldString", async () => {
  const testPath = "regex-test.md";
  const content = "Price: $10.50 (discount)";

  await writeFile(join(testVaultPath, testPath), content);

  const result = await fileSystem.patchNote({
    path: testPath,
    oldString: "$10.50 (discount)",
    newString: "$15.00 (regular)",
    replaceAll: false
  });

  expect(result.success).toBe(true);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("$15.00 (regular)");
});

// Note: searchNotes is in SearchService, not FileSystemService
// Search tests with regex special chars should be in search.test.ts

// ============================================================================
// UNICODE AND INTERNATIONAL PATHS
// ============================================================================

test("handles unicode in file paths", async () => {
  const testPath = "日本語/ノート.md";
  const content = "# Japanese note";

  await mkdir(join(testVaultPath, "日本語"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("Japanese note");
});

test("handles emoji in file paths", async () => {
  const testPath = "📁/🎉.md";
  const content = "# Emoji note";

  await mkdir(join(testVaultPath, "📁"), { recursive: true });
  await writeFile(join(testVaultPath, testPath), content);

  const note = await fileSystem.readNote(testPath);
  expect(note.content).toContain("Emoji note");
});

// ============================================================================
// VAULT STATS TESTS
// ============================================================================

test("get vault stats with empty vault", async () => {
  const stats = await fileSystem.getVaultStats();

  expect(stats.totalNotes).toBe(0);
  expect(stats.totalFolders).toBe(0);
  expect(stats.totalSize).toBe(0);
  expect(stats.recentlyModified).toHaveLength(0);
});

test("get vault stats counts notes and folders", async () => {
  await mkdir(join(testVaultPath, "folder1"), { recursive: true });
  await mkdir(join(testVaultPath, "folder2/nested"), { recursive: true });
  await writeFile(join(testVaultPath, "note1.md"), "# Note 1");
  await writeFile(join(testVaultPath, "folder1/note2.md"), "# Note 2");
  await writeFile(join(testVaultPath, "folder2/nested/note3.md"), "# Note 3");

  const stats = await fileSystem.getVaultStats();

  expect(stats.totalNotes).toBe(3);
  expect(stats.totalFolders).toBe(3); // folder1, folder2, folder2/nested
  expect(stats.totalSize).toBeGreaterThan(0);
});

test("get vault stats returns recently modified files in order", async () => {
  // Create files with slight delays to ensure different modification times
  await writeFile(join(testVaultPath, "old.md"), "# Old");
  await new Promise(resolve => setTimeout(resolve, 10));
  await writeFile(join(testVaultPath, "middle.md"), "# Middle");
  await new Promise(resolve => setTimeout(resolve, 10));
  await writeFile(join(testVaultPath, "recent.md"), "# Recent");

  const stats = await fileSystem.getVaultStats(3);

  expect(stats.recentlyModified).toHaveLength(3);
  expect(stats.recentlyModified[0]?.path).toBe("recent.md");
  expect(stats.recentlyModified[1]?.path).toBe("middle.md");
  expect(stats.recentlyModified[2]?.path).toBe("old.md");
});

test("get vault stats respects recentCount limit", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "# Note 1");
  await writeFile(join(testVaultPath, "note2.md"), "# Note 2");
  await writeFile(join(testVaultPath, "note3.md"), "# Note 3");

  const stats = await fileSystem.getVaultStats(2);

  expect(stats.recentlyModified).toHaveLength(2);
});

test("get vault stats excludes filtered paths", async () => {
  await mkdir(join(testVaultPath, ".obsidian"), { recursive: true });
  await mkdir(join(testVaultPath, ".git"), { recursive: true });
  await writeFile(join(testVaultPath, ".obsidian/config.json"), "{}");
  await writeFile(join(testVaultPath, ".git/config"), "git config");
  await writeFile(join(testVaultPath, "visible.md"), "# Visible");

  const stats = await fileSystem.getVaultStats();

  expect(stats.totalNotes).toBe(1);
  expect(stats.totalFolders).toBe(0); // .obsidian and .git are filtered
  expect(stats.recentlyModified.map(f => f.path)).toContain("visible.md");
  expect(stats.recentlyModified.map(f => f.path)).not.toContain(".obsidian/config.json");
});

test("get vault stats excludes files matched by custom ** ignored patterns", async () => {
  const customFilter = new PathFilter({
    ignoredPatterns: ["ignored/**"]
  });
  const customFileSystem = new FileSystemService(testVaultPath, customFilter);

  await mkdir(join(testVaultPath, "ignored"), { recursive: true });
  await mkdir(join(testVaultPath, "ignored/nested"), { recursive: true });
  await writeFile(join(testVaultPath, "ignored/something.md"), "# Disallowed 1");
  await writeFile(join(testVaultPath, "ignored/nested/something.md"), "# Disallowed 2");
  await writeFile(join(testVaultPath, "visible.md"), "# Visible");

  const stats = await customFileSystem.getVaultStats(10);
  const recentPaths = stats.recentlyModified.map(file => file.path);

  expect(stats.totalNotes).toBe(1);
  expect(recentPaths).toContain("visible.md");
  expect(recentPaths).not.toContain("ignored/something.md");
  expect(recentPaths).not.toContain("ignored/nested/something.md");
});

test("get vault stats includes notes inside directories that contain dots", async () => {
  await mkdir(join(testVaultPath, "2026.03"), { recursive: true });
  await writeFile(join(testVaultPath, "2026.03/nested.md"), "# Nested");
  await writeFile(join(testVaultPath, "root.md"), "# Root");

  const stats = await fileSystem.getVaultStats(10);
  const recentPaths = stats.recentlyModified.map(file => file.path);

  expect(stats.totalNotes).toBe(2);
  expect(stats.totalFolders).toBe(1);
  expect(recentPaths).toContain("2026.03/nested.md");
  expect(recentPaths).toContain("root.md");
});

test("get vault stats calculates total size correctly", async () => {
  const content1 = "# Note 1 with some content";
  const content2 = "# Note 2 with more content here";
  await writeFile(join(testVaultPath, "note1.md"), content1);
  await writeFile(join(testVaultPath, "note2.md"), content2);

  const stats = await fileSystem.getVaultStats();

  const expectedSize = Buffer.byteLength(content1) + Buffer.byteLength(content2);
  expect(stats.totalSize).toBe(expectedSize);
});

// ============================================================================
// ERROR MESSAGE TESTS
// ============================================================================

test("error messages include remediation suggestions for file not found", async () => {
  await expect(fileSystem.readNote("nonexistent.md"))
    .rejects.toThrow(/list_directory/);
});

test("error messages include remediation suggestions for access denied", async () => {
  await expect(fileSystem.readNote(".obsidian/config.json"))
    .rejects.toThrow(/restricted/);
});

test("error messages include remediation suggestions for path traversal", async () => {
  await expect(fileSystem.readNote("../outside.md"))
    .rejects.toThrow(/within the vault/);
});

// ============================================================================
// LIST ALL TAGS
// ============================================================================

test("listAllTags returns frontmatter tags with counts", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "---\ntags:\n  - project\n  - active\n---\n# Note 1");
  await writeFile(join(testVaultPath, "note2.md"), "---\ntags:\n  - project\n  - done\n---\n# Note 2");

  const tags = await fileSystem.listAllTags();
  const projectTag = tags.find(t => t.tag === "project");
  const activeTag = tags.find(t => t.tag === "active");
  const doneTag = tags.find(t => t.tag === "done");

  expect(projectTag?.count).toBe(2);
  expect(activeTag?.count).toBe(1);
  expect(doneTag?.count).toBe(1);
});

test("listAllTags returns inline hashtags with counts", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "# Note\nSome text #idea and #project here");
  await writeFile(join(testVaultPath, "note2.md"), "# Note\nAnother #idea");

  const tags = await fileSystem.listAllTags();
  const ideaTag = tags.find(t => t.tag === "idea");
  const projectTag = tags.find(t => t.tag === "project");

  expect(ideaTag?.count).toBe(2);
  expect(projectTag?.count).toBe(1);
});

test("listAllTags merges frontmatter and inline tags", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "---\ntags:\n  - project\n---\n# Note\nAlso #project inline");

  const tags = await fileSystem.listAllTags();
  const projectTag = tags.find(t => t.tag === "project");

  expect(projectTag?.count).toBe(2);
});

test("listAllTags normalizes case", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "---\ntags:\n  - Project\n---\n# Note");
  await writeFile(join(testVaultPath, "note2.md"), "# Note\n#project here");

  const tags = await fileSystem.listAllTags();
  const projectTag = tags.find(t => t.tag === "project");

  expect(projectTag?.count).toBe(2);
});

test("listAllTags handles nested tags", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "---\ntags:\n  - status/active\n---\n# Note\n#status/done");

  const tags = await fileSystem.listAllTags();
  const activeTag = tags.find(t => t.tag === "status/active");
  const doneTag = tags.find(t => t.tag === "status/done");

  expect(activeTag?.count).toBe(1);
  expect(doneTag?.count).toBe(1);
});

test("listAllTags returns sorted by count descending", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "---\ntags:\n  - rare\n  - common\n---\n# Note");
  await writeFile(join(testVaultPath, "note2.md"), "---\ntags:\n  - common\n---\n# Note\n#common again");

  const tags = await fileSystem.listAllTags();

  expect(tags[0]?.tag).toBe("common");
  expect(tags[0]?.count).toBe(3);
});

test("listAllTags returns empty array for vault with no tags", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "# Just a heading\nNo tags here");

  const tags = await fileSystem.listAllTags();
  expect(tags).toEqual([]);
});

test("listAllTags skips system directories", async () => {
  await mkdir(join(testVaultPath, ".obsidian"), { recursive: true });
  await writeFile(join(testVaultPath, ".obsidian/config.json"), '{"tags": ["hidden"]}');
  await writeFile(join(testVaultPath, "note.md"), "---\ntags:\n  - visible\n---\n# Note");

  const tags = await fileSystem.listAllTags();

  expect(tags).toHaveLength(1);
  expect(tags[0]?.tag).toBe("visible");
});

test("listAllTags applies minCount before limit (#291)", async () => {
  await writeFile(join(testVaultPath, "note1.md"), "# A\n#alpha #beta #gamma #delta");
  await writeFile(join(testVaultPath, "note2.md"), "# B\n#alpha #beta #gamma");
  await writeFile(join(testVaultPath, "note3.md"), "# C\n#alpha");

  const all = await fileSystem.listAllTags();
  expect(await fileSystem.listAllTags({})).toEqual(all);
  expect(await fileSystem.listAllTags({ limit: 2 })).toEqual(all.slice(0, 2));
  expect(await fileSystem.listAllTags({ minCount: 2 })).toEqual([
    { tag: "alpha", count: 3 },
    { tag: "beta", count: 2 },
    { tag: "gamma", count: 2 }
  ]);
  expect(await fileSystem.listAllTags({ minCount: 2, limit: 2 })).toEqual([
    { tag: "alpha", count: 3 },
    { tag: "beta", count: 2 }
  ]);
  expect(await fileSystem.listAllTags({ minCount: 4 })).toEqual([]);
});

describe("classifyWriteError (#109)", () => {
  const mk = (code?: string, message = "boom") => {
    const e = new Error(message) as NodeJS.ErrnoException;
    if (code) e.code = code;
    return e;
  };

  test("real ENOSPC maps to 'No space left on device'", () => {
    expect(classifyWriteError(mk("ENOSPC"), "n.md").message).toBe(
      "No space left on device: n.md"
    );
  });

  test("EACCES and EPERM map to 'Permission denied'", () => {
    expect(classifyWriteError(mk("EACCES"), "n.md").message).toBe("Permission denied: n.md");
    expect(classifyWriteError(mk("EPERM"), "n.md").message).toBe("Permission denied: n.md");
  });

  test("EROFS maps to 'Read-only filesystem'", () => {
    expect(classifyWriteError(mk("EROFS"), "n.md").message).toBe("Read-only filesystem: n.md");
  });

  test("error whose message merely contains 'space' is NOT mislabeled as ENOSPC (#109)", () => {
    const err = mk(undefined, "invalid whitespace in namespace");
    const out = classifyWriteError(err, "n.md");
    // No fs code + a real Error => preserved as-is, never rewritten to ENOSPC
    expect(out).toBe(err);
    expect(out.message).not.toContain("No space left on device");
  });

  test("unknown fs code falls back to a 'Failed to write file' wrapper preserving the message", () => {
    const out = classifyWriteError(mk("EBUSY", "resource busy"), "n.md");
    expect(out.message).toBe("Failed to write file: n.md - resource busy");
  });

  test("non-Error value yields a generic failure", () => {
    expect(classifyWriteError("nope", "n.md").message).toBe(
      "Failed to write file: n.md - Unknown error"
    );
  });
});

// ============================================================================
// FIND PATH FOR WIKI LINK TESTS
// ============================================================================

describe("findPathForWikiLink (#101)", () => {
  test("findPathForWikiLink returns empty array on zero match", async () => {
    await writeFile(join(testVaultPath, "Other.md"), "# Other");
    const matches = await fileSystem.findPathForWikiLink("Missing");
    expect(matches).toEqual([]);
  });

  test("findPathForWikiLink returns single match as one-element array", async () => {
    await writeFile(join(testVaultPath, "Note.md"), "# Note");
    const matches = await fileSystem.findPathForWikiLink("Note");
    expect(matches).toEqual(["Note.md"]);
  });

  test("findPathForWikiLink sorts root before nested", async () => {
    await writeFile(join(testVaultPath, "Note.md"), "# root");
    await mkdir(join(testVaultPath, "deep/nested"), { recursive: true });
    await writeFile(join(testVaultPath, "deep/nested/Note.md"), "# nested");
    const matches = await fileSystem.findPathForWikiLink("Note");
    expect(matches).toEqual(["Note.md", "deep/nested/Note.md"]);
  });

  test("findPathForWikiLink alphabetical tiebreak at equal depth", async () => {
    await mkdir(join(testVaultPath, "zeta"), { recursive: true });
    await mkdir(join(testVaultPath, "alpha"), { recursive: true });
    await writeFile(join(testVaultPath, "zeta/Note.md"), "# zeta");
    await writeFile(join(testVaultPath, "alpha/Note.md"), "# alpha");
    const matches = await fileSystem.findPathForWikiLink("Note");
    expect(matches).toEqual(["alpha/Note.md", "zeta/Note.md"]);
  });

  test("findPathForWikiLink throws on empty name (caller misuse)", async () => {
    await expect(fileSystem.findPathForWikiLink("")).rejects.toThrow(/Empty wiki link/);
    await expect(fileSystem.findPathForWikiLink("   ")).rejects.toThrow(/Empty wiki link/);
  });

  test("findPathForWikiLink resolves path-qualified name to exact path", async () => {
    await writeFile(join(testVaultPath, "Note.md"), "# root");
    await mkdir(join(testVaultPath, "deep"), { recursive: true });
    await writeFile(join(testVaultPath, "deep/Note.md"), "# deep");
    const matches = await fileSystem.findPathForWikiLink("deep/Note");
    expect(matches).toEqual(["deep/Note.md"]);
  });

  test("findPathForWikiLink path-qualified name does not match basename elsewhere", async () => {
    await writeFile(join(testVaultPath, "Note.md"), "# root");
    const matches = await fileSystem.findPathForWikiLink("missing/Note");
    expect(matches).toEqual([]);
  });

  test("findPathForWikiLink path-qualified name matches nested folders", async () => {
    await mkdir(join(testVaultPath, "a/b"), { recursive: true });
    await writeFile(join(testVaultPath, "a/b/Note.md"), "# nested");
    const matches = await fileSystem.findPathForWikiLink("a/b/Note");
    expect(matches).toEqual(["a/b/Note.md"]);
  });
});

describe("drive-qualified and cross-drive paths stay inside the vault", () => {
  test("isInsideVault rejects Windows drive escapes", () => {
    const v = "C:\\vault";
    // join() nests the drive under the vault; relative() then returns an absolute path.
    expect(isInsideVault(v, win32.resolve(win32.join(v, "C:/outside/escape.md")), win32)).toBe(false);
    expect(isInsideVault(v, "C:\\outside\\escape.md", win32)).toBe(false);
    expect(isInsideVault(v, "D:\\outside\\escape.md", win32)).toBe(false);
    expect(isInsideVault(v, "C:\\", win32)).toBe(false);
    expect(isInsideVault(v, "C:\\vault", win32)).toBe(true);
    expect(isInsideVault(v, "C:\\vault\\notes\\a.md", win32)).toBe(true);
    expect(isInsideVault(v, "C:\\vault\\..notes\\a.md", win32)).toBe(true);
  });

  test("isInsideVault on POSIX", () => {
    expect(isInsideVault("/vault", "/outside/a.md", posix)).toBe(false);
    expect(isInsideVault("/vault", "/vault/../x.md", posix)).toBe(false);
    expect(isInsideVault("/vault", "/vault/a.md", posix)).toBe(true);
  });

  test.each(["C:/outside/escape.md", "D:/outside/escape.md", "c:\\outside\\escape.md"])(
    "every note tool rejects %s",
    async (p) => {
      // Drive paths fail either the colon rule in PathFilter or the
      // traversal check in resolvePath, depending on which runs first.
      const msg = /Path traversal not allowed|Access denied/;
      await expect(fileSystem.writeNote({ path: p, content: "x", mode: "overwrite" })).rejects.toThrow(msg);
      await expect(fileSystem.writeNote({ path: p, content: "x", mode: "append" })).rejects.toThrow(msg);
      await expect(fileSystem.readNote(p)).rejects.toThrow(msg);
      const patch = await fileSystem.patchNote({ path: p, oldString: "a", newString: "b" });
      expect(patch.success).toBe(false);
      expect(patch.message).toMatch(msg);
      expect(await readdir(testVaultPath)).toEqual([]);
    },
  );
});

test("a note symlink to a non-note file is not readable", async () => {
  await writeFile(join(testVaultPath, "LICENSE"), "lic");
  await writeFile(join(testVaultPath, "real.md"), "# ok");
  await symlink("LICENSE", join(testVaultPath, "a.md"));
  await symlink("real.md", join(testVaultPath, "b.md"));
  await expect(fileSystem.readNote("a.md")).rejects.toThrow(/Access denied/);
  expect((await fileSystem.readNote("b.md")).content).toContain("# ok");
});

describe("move_file keeps notes and non-notes apart", () => {
  const move = (oldPath: string, newPath: string) =>
    fileSystem.moveFile({ oldPath, newPath, confirmOldPath: oldPath, confirmNewPath: newPath });

  test.each([
    ["LICENSE", "LICENSE.md"],
    ["credentials.json", "c.md"],
  ])("rejects non-note %s -> note %s", async (from, to) => {
    await writeFile(join(testVaultPath, from), "secret");
    const result = await move(from, to);
    expect(result.success).toBe(false);
    expect(result.message).toContain("Access denied");
    expect(existsSync(join(testVaultPath, to))).toBe(false);
    expect(await readFile(join(testVaultPath, from), "utf-8")).toBe("secret");
  });

  test("rejects note -> non-note", async () => {
    await writeFile(join(testVaultPath, "payload.md"), "#!/bin/sh\necho pwned");
    const result = await move("payload.md", "run.sh");
    expect(result.success).toBe(false);
    expect(result.message).toContain("Access denied");
    expect(existsSync(join(testVaultPath, "run.sh"))).toBe(false);
  });

  test.each([
    ["a.md", "folder/b.md"],
    ["photo.png", "photo.jpg"],
  ])("allows same-class move %s -> %s", async (from, to) => {
    await writeFile(join(testVaultPath, from), "data");
    const result = await move(from, to);
    expect(result.success).toBe(true);
    expect(await readFile(join(testVaultPath, to), "utf-8")).toBe("data");
  });
});

describe("real paths come from realpathSync.native", () => {
  // On Windows the JS realpathSync leaves 8.3 short names (GIT~1, OBSIDI~1)
  // unexpanded, so the deny-list saw GIT~1 instead of .git. That cannot run
  // here; these cases cover the same native-vs-typed gap on case-insensitive
  // or Unicode-folding filesystems (macOS APFS) and skip elsewhere.
  test("vault opened with a case variant resolves to the on-disk name", async (ctx) => {
    await mkdir(join(testVaultPath, "Vault"));
    const typed = join(testVaultPath, "vault");
    if (!existsSync(typed)) ctx.skip();
    await writeFile(join(testVaultPath, "Vault", "n.md"), "# n");
    const service = new FileSystemService(typed);
    expect(service.getVaultPath()).toBe(realpathSync.native(typed));
    expect(service.getVaultPath().endsWith("Vault")).toBe(true);
    expect((await service.readNote("n.md")).content).toContain("# n");
    expect((await service.readNote(join(typed, "n.md"))).content).toContain("# n");
  });

  test("a name the filesystem folds onto a restricted folder is denied", async (ctx) => {
    // APFS folds U+017F (long s) to s, so this name opens node_modules.
    const folded = "node_module" + String.fromCharCode(0x17f);
    await mkdir(join(testVaultPath, "node_modules"));
    await writeFile(join(testVaultPath, "node_modules", "x.md"), "nm");
    if (!existsSync(join(testVaultPath, folded, "x.md"))) ctx.skip();
    await expect(fileSystem.readNote(`${folded}/x.md`)).rejects.toThrow(/Access denied/);
    await expect(fileSystem.writeNote({ path: `${folded}/new.md`, content: "x" })).rejects.toThrow(/Access denied/);
    expect(existsSync(join(testVaultPath, "node_modules", "new.md"))).toBe(false);
  });
});

describe("flow-style frontmatter lists (#288)", () => {
  const note = "---\ntags: [mcpvault-eval, fixture]\n---\nBody\n";
  const read = async () => (await readFile(join(testVaultPath, "flow.md"), "utf-8"));

  test.each(["append", "prepend"] as const)("write_note %s keeps the tags line byte-identical", async (mode) => {
    await writeFile(join(testVaultPath, "flow.md"), note);
    await fileSystem.writeNote({ path: "flow.md", content: "more\n", mode });
    expect((await read()).startsWith("---\ntags: [mcpvault-eval, fixture]\n---\n")).toBe(true);
  });

  test("update_frontmatter keeps an untouched tags line byte-identical", async () => {
    await writeFile(join(testVaultPath, "flow.md"), note);
    await fileSystem.updateFrontmatter({ path: "flow.md", frontmatter: { status: "x" } });
    expect(await read()).toBe("---\ntags: [mcpvault-eval, fixture]\nstatus: x\n---\nBody\n");
  });
});

describe("data integrity and correctness regressions", () => {
  test("move_file rejects same-path move even with overwrite=true without deleting source", async () => {
    await writeFile(join(testVaultPath, "sample.pdf"), "keep-me");
    const result = await fileSystem.moveFile({
      oldPath: "sample.pdf",
      newPath: "sample.pdf",
      confirmOldPath: "sample.pdf",
      confirmNewPath: "sample.pdf",
      overwrite: true
    });
    expect(result.success).toBe(false);
    expect(result.message).toContain("Source and target paths are the same");
    expect(await readFile(join(testVaultPath, "sample.pdf"), "utf-8")).toBe("keep-me");
  });

  test("concurrent move_file with overwrite=false lets only one succeed and preserves loser", async () => {
    await writeFile(join(testVaultPath, "a.pdf"), "from-a");
    await writeFile(join(testVaultPath, "b.pdf"), "from-b");
    const results = await Promise.all([
      fileSystem.moveFile({ oldPath: "a.pdf", newPath: "out.pdf", confirmOldPath: "a.pdf", confirmNewPath: "out.pdf", overwrite: false }),
      fileSystem.moveFile({ oldPath: "b.pdf", newPath: "out.pdf", confirmOldPath: "b.pdf", confirmNewPath: "out.pdf", overwrite: false })
    ]);
    expect(results.filter(r => r.success)).toHaveLength(1);
    const out = await readFile(join(testVaultPath, "out.pdf"), "utf-8");
    const loser = out === "from-a" ? "b.pdf" : "a.pdf";
    expect(await readFile(join(testVaultPath, loser), "utf-8")).toBe(out === "from-a" ? "from-b" : "from-a");
  });

  test.skipIf(process.platform === "win32")("move_note preserves POSIX file permissions", async () => {
    const src = join(testVaultPath, "private.md");
    await writeFile(src, "secret", { mode: 0o600 });
    const result = await fileSystem.moveNote({ oldPath: "private.md", newPath: "renamed.md" });
    expect(result.success).toBe(true);
    const { stat } = await import("node:fs/promises");
    expect((await stat(join(testVaultPath, "renamed.md"))).mode & 0o777).toBe(0o600);
  });

  test("delete_note rejects invalid trashMode without deleting the file", async () => {
    await writeFile(join(testVaultPath, "keep.md"), "safe");
    const result = await fileSystem.deleteNote({
      path: "keep.md",
      confirmPath: "keep.md",
      trashMode: "vault" as any
    });
    expect(result.success).toBe(false);
    expect(result.message).toContain("Invalid trashMode");
    expect(await readFile(join(testVaultPath, "keep.md"), "utf-8")).toBe("safe");
  });

  test("delete_note local trash collision preserves non-.md note extensions", async () => {
    await writeFile(join(testVaultPath, "note.txt"), "v1");
    expect((await fileSystem.deleteNote({ path: "note.txt", confirmPath: "note.txt", trashMode: "local" })).success).toBe(true);
    await writeFile(join(testVaultPath, "note.txt"), "v2");
    expect((await fileSystem.deleteNote({ path: "note.txt", confirmPath: "note.txt", trashMode: "local" })).success).toBe(true);
    const trashed = await readdir(join(testVaultPath, ".trash"));
    expect(trashed.every(name => name.endsWith(".txt"))).toBe(true);
    expect(trashed).toHaveLength(2);
  });

  test("manage_tags add/remove only mutates frontmatter and leaves inline tags alone (#275)", async () => {
    await writeFile(join(testVaultPath, "tags.md"), "---\ntags: coffee\n---\nSome #work/project and #home.");
    const added = await fileSystem.manageTags({ path: "tags.md", operation: "add", tags: ["new"] });
    expect(added.success).toBe(true);
    expect(added.tags).toEqual(["coffee", "new"]);
    const raw = await readFile(join(testVaultPath, "tags.md"), "utf-8");
    expect(raw).not.toContain("- work");
    expect(raw).not.toContain("- home");
    expect(raw).toContain("Some #work/project and #home.");

    const listed = await fileSystem.manageTags({ path: "tags.md", operation: "list" });
    expect(listed.tags).toEqual(expect.arrayContaining(["coffee", "new", "work/project", "home"]));

    const all = await fileSystem.listAllTags();
    expect(all.map(t => t.tag)).toEqual(expect.arrayContaining(["coffee", "new", "work/project", "home"]));
  });

  test.each(["work, urgent", "work urgent"])("splits a one-line tags value into its tags (%s)", async (value) => {
    await writeFile(join(testVaultPath, "tags.md"), `---\ntags: ${value}\n---\nBody\n`);
    expect((await fileSystem.listAllTags()).map(t => t.tag).sort()).toEqual(["urgent", "work"]);

    const added = await fileSystem.manageTags({ path: "tags.md", operation: "add", tags: ["work", "new"] });
    expect(added.tags).toEqual(["work", "urgent", "new"]);

    const removed = await fileSystem.manageTags({ path: "tags.md", operation: "remove", tags: ["urgent"] });
    expect(removed.tags).toEqual(["work", "new"]);
    expect((await fileSystem.readNote("tags.md")).frontmatter.tags).toEqual(["work", "new"]);
  });

  test("write_note append/prepend without frontmatter preserves empty/JSON/BOM headers byte-for-byte", async () => {
    for (const [name, initial] of [
      ["empty.md", "---\n---\nhello\n"],
      ["json.md", "---json\n{\"a\":1}\n---\nhello\n"],
      ["bom.md", "\ufeff---\na: 1\n---\nhello\n"],
    ] as const) {
      await writeFile(join(testVaultPath, name), initial);
      await fileSystem.writeNote({ path: name, mode: "append", content: "more" });
      expect(await readFile(join(testVaultPath, name), "utf-8")).toBe(initial + "more");
    }
    await writeFile(join(testVaultPath, "pre-bom.md"), "\ufeff---\na: 1\n---\nhello\n");
    await fileSystem.writeNote({ path: "pre-bom.md", mode: "prepend", content: "top\n" });
    expect(await readFile(join(testVaultPath, "pre-bom.md"), "utf-8")).toBe("\ufeff---\na: 1\n---\ntop\nhello\n");
  });

  test("findPathForWikiLink resolves notes inside dotted folders", async () => {
    await mkdir(join(testVaultPath, "2026.12"), { recursive: true });
    await writeFile(join(testVaultPath, "2026.12/Diary.md"), "# Diary");
    expect(await fileSystem.findPathForWikiLink("2026.12/Diary")).toEqual(["2026.12/Diary.md"]);
    expect(await fileSystem.findPathForWikiLink("Diary")).toEqual(["2026.12/Diary.md"]);
  });
});

describe("vault path with a trailing separator (drive or share root, #281)", () => {
  beforeEach(() => {
    (fileSystem as any).vaultPath = (fileSystem as any).vaultPath + "/";
  });

  test("patchNote succeeds", async () => {
    await writeFile(join(testVaultPath, "root-note.md"), "alpha line\n");
    const result = await fileSystem.patchNote({ path: "root-note.md", oldString: "alpha", newString: "beta" });
    expect(result.success).toBe(true);
    expect(await readFile(join(testVaultPath, "root-note.md"), "utf-8")).toBe("beta line\n");
  });

  test("updateFrontmatter succeeds", async () => {
    await writeFile(join(testVaultPath, "fm-note.md"), "body\n");
    await fileSystem.updateFrontmatter({ path: "fm-note.md", frontmatter: { tested: true } });
    expect(await readFile(join(testVaultPath, "fm-note.md"), "utf-8")).toContain("tested: true");
  });
});

describe("linked notes", () => {
  let vault: string;
  let external: string;
  let service: FileSystemService;
  const path = "Shared/Plan.md";

  beforeEach(async () => {
    vault = join(testVaultPath, "vault");
    external = join(testVaultPath, ".local", "notes");
    await mkdir(vault);
    await mkdir(external, { recursive: true });
    await writeFile(join(external, "Plan.md"), "# Plan\n#shared");
    await symlink(external, join(vault, "Shared"), "dir");
    await symlink(join(external, "Plan.md"), join(vault, "Alias.md"));
    service = new FileSystemService(vault, undefined, undefined, { followSymlinks: true });
  });

  test("requires opt-in and exposes only vault paths", async () => {
    const defaults = new FileSystemService(vault);
    expect(await defaults.listDirectory()).toEqual({ files: [], directories: [] });
    await expect(defaults.readNote(path)).rejects.toThrow(/outside vault/);
    expect((await defaults.getVaultStats()).totalNotes).toBe(0);
    expect(await service.listDirectory()).toEqual({ files: ["Alias.md"], directories: ["Shared"] });
    expect((await service.listDirectory("Shared")).files).toEqual(["Plan.md"]);
    expect((await service.readNote(path)).content).toContain("# Plan");
    expect(await service.getNotesInfo([path])).toMatchObject([{ path, size: expect.any(Number) }]);
    expect(await service.getNoteOutline(path)).toMatchObject([{ text: "Plan" }]);
    expect(await service.readNoteLines({ path, startLine: 1, endLine: 1 })).toBe("# Plan");
    expect(await service.manageTags({ path, operation: "list" })).toMatchObject({ success: true, tags: ["shared"] });
    for (const bad of ["../.local/notes/Plan.md", join(external, "Plan.md")]) {
      await expect(service.readNote(bad)).rejects.toThrow(/traversal|denied/i);
      await expect(service.writeNote({ path: bad, content: "bad" })).rejects.toThrow();
    }
  });

  test("rejects writes and both move directions across external links", async () => {
    await service.writeNote({ path: "local.md", content: "local" });
    for (const operation of ["add", "remove"] as const) {
      expect(await service.manageTags({ path, operation, tags: ["shared"] })).toMatchObject({ success: false });
    }
    for (const dest of ["Alias.md", "Shared/new/file.md"]) {
      await expect(service.writeNote({ path: dest, content: "changed" })).rejects.toThrow(/outside vault/);
    }
    for (const [oldPath, newPath] of [[path, "moved.md"], ["local.md", "Shared/new.md"]] as const) {
      await expect(service.moveNote({ oldPath, newPath })).rejects.toThrow(/outside vault/);
      await expect(service.moveFile({ oldPath, newPath, confirmOldPath: oldPath, confirmNewPath: newPath })).rejects.toThrow(/outside vault/);
    }
    expect(existsSync(join(external, "new"))).toBe(false);
    expect(await readFile(join(external, "Plan.md"), "utf8")).toContain("# Plan");
  });

  test("edits internal link targets and preserves the note on cross-device trash failure", async () => {
    await writeFile(join(vault, "local.md"), "before");
    await symlink(join(vault, "local.md"), join(vault, "internal.md"));
    await service.writeNote({ path: "internal.md", content: "after" });
    expect(realpathSync.native(join(vault, "internal.md"))).toBe(realpathSync.native(join(vault, "local.md")));
    fsFaults.rename = Object.assign(new Error("Cross-device rename"), { code: "EXDEV" });
    try {
      const result = await service.deleteNote({ path: "local.md", confirmPath: "local.md", trashMode: "local" });
      expect(result.success).toBe(false);
      expect(await readFile(join(vault, "local.md"), "utf8")).toContain("after");
      expect(existsSync(join(vault, ".trash/local.md"))).toBe(false);
    } finally {
      fsFaults.rename = undefined;
    }
  });

  test("reports external backlinks when a local note moves", async () => {
    await writeFile(join(external, "Plan.md"), "[[Local]]");
    await symlink(vault, join(external, "back"), "dir");
    await mkdir(join(external, ".git"));
    await writeFile(join(external, ".git", "secret.md"), "[[Local]]");
    await symlink(join(external, ".git"), join(vault, "Hidden"), "dir");
    await symlink(join(external, "missing"), join(vault, "Dangling"), "dir");

    await writeFile(join(vault, "Local.md"), "local");
    const moved = await service.moveNote({ oldPath: "Local.md", newPath: "Renamed.md", updateLinks: true });
    expect(moved).toMatchObject({ success: true, linkedFrom: ["Alias.md", path], linksUpdated: [] });
    expect(moved.linkUpdateFailures).toBeUndefined();
    expect(await readFile(join(external, 'Plan.md'), 'utf8')).toBe('[[Local]]');
    expect(moved.backlinkScanIncomplete).toBeUndefined();

    await writeFile(join(vault, "Local.md"), "local");
    const excluded = await service.moveNote({ oldPath: "Local.md", newPath: "Again.md" }, ["Shared/"]);
    expect(excluded).toMatchObject({ success: true, linkedFrom: ["Alias.md"] });

    await writeFile(join(vault, "Local.md"), "local");
    const defaults = await new FileSystemService(vault).moveNote({ oldPath: "Local.md", newPath: "Third.md" });
    expect(defaults).toMatchObject({ success: true, linkedFrom: [] });
  });

  test("excludes linked directories and file aliases from walks", async () => {
    const excludePaths = ["Shared/", "Alias.md"];
    expect(await service.getVaultStats(5, excludePaths)).toMatchObject({ totalNotes: 0, totalFolders: 0 });
    expect(await service.listAllTags({ excludePaths })).toEqual([]);
    expect(await service.findPathForWikiLink("Plan", excludePaths)).toEqual([]);
  });

  test("skips restricted, disguised and dangling targets", async () => {
    for (const [index, root] of [vault, external].entries()) {
      for (const dir of [".git", ".obsidian", "node_modules", ".ssh"]) {
        const alias = `link${index}${dir}`;
        await mkdir(join(root, dir));
        await writeFile(join(root, dir, "secret.md"), "#private");
        await symlink(join(root, dir), join(vault, alias), "dir");
        await expect(service.readNote(`${alias}/secret.md`)).rejects.toThrow(/denied/i);
      }
      for (const name of [".secret.md", "LICENSE"]) {
        const alias = `alias${index}${name}.md`;
        await writeFile(join(root, name), "#private");
        await symlink(join(root, name), join(vault, alias));
        await expect(service.readNote(alias)).rejects.toThrow(/denied/i);
      }
    }
    await symlink(join(external, ".ssh/secret.md"), join(external, "hidden.md"));
    await expect(service.readNote("Shared/hidden.md")).rejects.toThrow(/denied/i);
    expect((await service.listDirectory("Shared")).files).not.toContain("hidden.md");
    await symlink("loop-b", join(vault, "loop-a"), "dir");
    await symlink("loop-a", join(vault, "loop-b"), "dir");
    await expect(service.listDirectory("loop-a")).rejects.toThrow(/Circular symlink/);
    await symlink(join(external, "missing.md"), join(vault, "broken.md"));
    await expect(service.writeNote({ path: "broken.md", content: "x" })).rejects.toThrow(/Cannot resolve symlink/);
    // The vault-root LICENSE written above is a real file, so listing shows it;
    // none of the aliases to restricted or dangling targets appear.
    expect(await service.listDirectory()).toEqual({ directories: ["Shared"], files: ["Alias.md", "LICENSE"] });
    expect((await service.getVaultStats()).totalNotes).toBe(2);
  });

  test("directory cycles terminate without suppressing sibling aliases", async () => {
    await symlink(external, join(vault, "Other"), "dir");
    await symlink(vault, join(external, "back"), "dir");
    await symlink(external, join(external, "self"), "dir");
    await mkdir(join(external, "sub"));
    await symlink(external, join(external, "sub/up"), "dir");
    expect(await service.findPathForWikiLink("Plan")).toEqual(["Other/Plan.md", path]);
    expect(await service.findPathForWikiLink("Shared/Plan")).toEqual([path]);
    expect(await service.findPathForWikiLink("Alias")).toEqual(["Alias.md"]);
    expect(await service.getVaultStats()).toMatchObject({ totalNotes: 3, totalFolders: 4 });
    expect(await service.listAllTags()).toEqual([{ tag: "shared", count: 3 }]);
  });
});

// ============================================================================
// MOVE_NOTE BACKLINK REPORT (#274)
// ============================================================================

describe("moveNote backlink report (#274)", () => {
  test.each([true, false])("repairs only live spans with source duplicate: %s", async duplicate => {
    for (const dir of ['a', 'b', 'c']) await mkdir(join(testVaultPath, dir));
    await writeFile(join(testVaultPath, 'a/Wisp.md'), '[[a/Wisp.md]]');
    await writeFile(join(testVaultPath, 'b/Halo.md'), '');
    if (duplicate) await writeFile(join(testVaultPath, 'b/Wisp.md'), '');
    const ref = join(testVaultPath, 'Index.md');
    const tail = '  \r\n> `[[a/Wisp]]` \\[[a/Wisp]]\r\n~~~\r\n[[a/Wisp]]\r\n~~~';
    await writeFile(ref, '\ufeffIntro\r\n> | ![[a/Wisp#Sky\\|glow]] | [[Wisp|fog]]' + tail);
    const result = await fileSystem.moveNote({ oldPath: 'a/Wisp.md', newPath: 'c/Halo.md', updateLinks: true });
    expect(result.linksUpdated).toEqual(['Index.md', 'c/Halo.md']);
    expect(await readFile(ref, 'utf8')).toBe(`\ufeffIntro\r\n> | ![[c/Halo#Sky\\|glow]] | [[${duplicate ? 'Wisp' : 'c/Halo'}|fog]]` + tail);
    expect(await readFile(join(testVaultPath, 'c/Halo.md'), 'utf8')).toBe('[[c/Halo.md]]');
  });

  test.each(['sub/Old.md', 'sub/ New.md', 'sub/New .md'])('reports no edits for %s', async newPath => {
    await mkdir(join(testVaultPath, 'sub'));
    await writeFile(join(testVaultPath, 'Old.md'), '');
    await writeFile(join(testVaultPath, 'Index.md'), '[[Old]]');
    const result = await fileSystem.moveNote({oldPath: 'Old.md', newPath, updateLinks: true});
    expect(result).toMatchObject({success: true, linksUpdated: []});
    expect(await readFile(join(testVaultPath, 'Index.md'), 'utf8')).toBe('[[Old]]');
  });

  test('leaves ambiguous root destinations for manual repair', async () => {
    await mkdir(join(testVaultPath, 'other'));
    await writeFile(join(testVaultPath, 'other/New.md'), '');
    await writeFile(join(testVaultPath, 'Old.md'), '');
    await writeFile(join(testVaultPath, 'Index.md'), '[[Old]]');
    const result = await fileSystem.moveNote({oldPath: 'Old.md', newPath: 'New.md', updateLinks: true});
    expect(result).toMatchObject({success: true, linkedFrom: ['Index.md'], linksUpdated: []});
    expect(await readFile(join(testVaultPath, 'Index.md'), 'utf8')).toBe('[[Old]]');
  });
  test("reports sorted deduplicated Markdown referrers across all link forms without modifying any referrer", async () => {
    await mkdir(join(testVaultPath, "notes"), { recursive: true });
    await mkdir(join(testVaultPath, "deep/nested"), { recursive: true });
    await writeFile(join(testVaultPath, "notes/Old.md"), "# Old\n");

    const refA = [
      "Plain [[Old]] and duplicate [[Old]].",
      "Alias [[Old|the old note]] and table | [[Old\\|escaped pipe]] |.",
      "Heading [[Old#Section]] and block [[Old#^block-1]].",
      "Heading+alias [[Old#Section|see]] and table | [[Old#Section\\|see]] |.",
      "Embed ![[Old]] and ![[notes/Old.md#Sec\\|x]].",
      "Explicit [[Old.md]] and qualified [[notes/Old]] and [[notes/Old.md]].",
    ].join("\n");
    const refB = "---\nrelated: \"[[Old]]\"\n---\nBody.\n";
    const refIgnored = [
      "Partial: [[Older]] [[Old-thing]] [[Old Notes]] [[other/Old]].",
      "Case mismatch: [[old]] [[OLD]].",
      "Escaped: \\[[Old]] \\![[Old]] \\[\\[Old]] ![[Old\\]].",
      "Inline code: `[[Old]]` and `` `[[Old]]` `` and ```[[Old]]```.",
      "```markdown",
      "[[Old]]",
      "```",
      "~~~",
      "![[notes/Old]]",
      "~~~",
    ].join("\n");

    await writeFile(join(testVaultPath, "z-ref.md"), refA);
    await writeFile(join(testVaultPath, "deep/nested/a-ref.md"), refB);
    await writeFile(join(testVaultPath, "ignored.md"), refIgnored);
    await writeFile(join(testVaultPath, "plain.txt"), "Non-markdown [[Old]]\n");

    const result = await fileSystem.moveNote({ oldPath: "notes/Old.md", newPath: "archive/New.md" });

    expect(result.success).toBe(true);
    expect(result.linkedFrom).toEqual(["deep/nested/a-ref.md", "z-ref.md"]);
    expect(result.ambiguousLinksSkipped).toBeUndefined();
    expect(result.backlinkScanIncomplete).toBeUndefined();
    expect(result.message).toContain("2 notes still link");
    expect(result.message).not.toContain(testVaultPath);

    // Report-only: referrers remain byte-identical.
    expect(await readFile(join(testVaultPath, "z-ref.md"), "utf-8")).toBe(refA);
    expect(await readFile(join(testVaultPath, "deep/nested/a-ref.md"), "utf-8")).toBe(refB);
    expect(await readFile(join(testVaultPath, "ignored.md"), "utf-8")).toBe(refIgnored);
    expect(await readFile(join(testVaultPath, "archive/New.md"), "utf-8")).toBe("# Old\n");
  });

  test("keeps leading spaces distinct from excluded siblings when scanning", async () => {
    await writeFile(join(testVaultPath, "Old.md"), "source");
    for (const dir of ["Archive", " Archive"]) await mkdir(join(testVaultPath, dir));
    await writeFile(join(testVaultPath, "Archive/ref.md"), "[[Old]]");
    await writeFile(join(testVaultPath, " Archive/ref.md"), "unrelated");
    await writeFile(join(testVaultPath, " Archive/real.md"), "[[Old]]");
    const result = await fileSystem.moveNote({ oldPath: "Old.md", newPath: "New.md" }, ["Archive"]);
    expect(result.linkedFrom).toEqual([" Archive/real.md"]);
    expect(result.backlinkScanIncomplete).toBeUndefined();
  });

  test("returns empty linkedFrom when nothing links to the moved note", async () => {
    await writeFile(join(testVaultPath, "Old.md"), "# Old\n");
    await writeFile(join(testVaultPath, "other.md"), "See [[Another]].\n");

    const result = await fileSystem.moveNote({ oldPath: "Old.md", newPath: "New.md" });

    expect(result.success).toBe(true);
    expect(result.linkedFrom).toEqual([]);
    expect(result.ambiguousLinksSkipped).toBeUndefined();
    expect(result.message).toBe("Successfully moved note from Old.md to New.md");
  });

  test("avoids reporting unchanged bare links on same-name folder moves while still reporting broken qualified links", async () => {
    await mkdir(join(testVaultPath, "inbox"), { recursive: true });
    await writeFile(join(testVaultPath, "inbox/Idea.md"), "# Idea\n");
    await writeFile(join(testVaultPath, "bare.md"), "See [[Idea]], [[Idea.md]], and ![[Idea#Part|p]].\n");
    await writeFile(join(testVaultPath, "qualified.md"), "See [[inbox/Idea]] and [[inbox/Idea.md#Sec\\|s]].\n");

    const result = await fileSystem.moveNote({ oldPath: "inbox/Idea.md", newPath: "done/Idea.md" });

    expect(result.success).toBe(true);
    expect(result.linkedFrom).toEqual(["qualified.md"]);
    expect(result.ambiguousLinksSkipped).toBeUndefined();

    // Moving from root to a folder with the same name leaves bare links valid too.
    await writeFile(join(testVaultPath, "RootIdea.md"), "# Root\n");
    await writeFile(join(testVaultPath, "root-ref.md"), "See [[RootIdea]] and [[RootIdea.md]].\n");
    const rootMove = await fileSystem.moveNote({ oldPath: "RootIdea.md", newPath: "done/RootIdea.md" });
    expect(rootMove.success).toBe(true);
    expect(rootMove.linkedFrom).toEqual([]);
    expect(rootMove.ambiguousLinksSkipped).toBeUndefined();
  });

  test("reports ambiguous bare names separately from linkedFrom (subfolder and root duplicates)", async () => {
    await mkdir(join(testVaultPath, "projects"), { recursive: true });
    await mkdir(join(testVaultPath, "archive"), { recursive: true });
    await writeFile(join(testVaultPath, "Plan.md"), "# Root plan\n");
    await writeFile(join(testVaultPath, "projects/Plan.md"), "# Project plan\n");
    await writeFile(join(testVaultPath, "only-bare.md"), "See [[Plan]] and [[Plan.md#Goals]].\n");
    await writeFile(join(testVaultPath, "only-qual.md"), "See [[projects/Plan|p]].\n");
    await writeFile(join(testVaultPath, "both.md"), "Bare [[Plan]] and qual [[projects/Plan.md]].\n");

    // Case 1: move subfolder copy while root duplicate remains.
    const subMove = await fileSystem.moveNote({ oldPath: "projects/Plan.md", newPath: "projects/Roadmap.md" });
    expect(subMove.success).toBe(true);
    expect(subMove.linkedFrom).toEqual(["both.md", "only-qual.md"]);
    expect(subMove.ambiguousLinksSkipped).toEqual(["both.md", "only-bare.md"]);
    expect(subMove.message).toContain("ambiguousLinksSkipped");

    // Case 2: move root copy while another subfolder duplicate remains.
    await writeFile(join(testVaultPath, "archive/Plan.md"), "# Archived plan\n");
    await writeFile(join(testVaultPath, "archive-qual.md"), "See [[archive/Plan]].\n");
    const rootMove = await fileSystem.moveNote({ oldPath: "Plan.md", newPath: "RootRoadmap.md" });
    expect(rootMove.success).toBe(true);
    expect(rootMove.linkedFrom).toEqual([]);
    expect(rootMove.ambiguousLinksSkipped).toEqual(["both.md", "only-bare.md"]);
    expect(await readFile(join(testVaultPath, "only-bare.md"), "utf-8")).toBe("See [[Plan]] and [[Plan.md#Goals]].\n");
  });

  test("respects PathFilter, --exclude, and symlink boundaries without exposing absolute paths", async () => {
    const outsideDir = await mkdtemp(join(tmpdir(), "mcpvault-outside-274-"));
    try {
      await mkdir(join(testVaultPath, "notes"), { recursive: true });
      await mkdir(join(testVaultPath, "Archive"), { recursive: true });
      await mkdir(join(testVaultPath, ".obsidian"), { recursive: true });
      await mkdir(join(testVaultPath, ".git"), { recursive: true });
      await mkdir(join(testVaultPath, "node_modules/pkg"), { recursive: true });
      await mkdir(join(testVaultPath, "secret"), { recursive: true });

      await writeFile(join(testVaultPath, "notes/Old.md"), "# Old\n");
      await writeFile(join(testVaultPath, "visible.md"), "See [[Old]].\n");
      // Restricted / excluded referrers AND duplicate Old.md files must be ignored.
      await writeFile(join(testVaultPath, "Archive/ref.md"), "See [[Old]].\n");
      await writeFile(join(testVaultPath, "Archive/Old.md"), "# Excluded dup\n");
      await writeFile(join(testVaultPath, ".obsidian/ref.md"), "See [[Old]].\n");
      await writeFile(join(testVaultPath, ".obsidian/Old.md"), "# Restricted dup\n");
      await writeFile(join(testVaultPath, ".git/ref.md"), "See [[Old]].\n");
      await writeFile(join(testVaultPath, "node_modules/pkg/ref.md"), "See [[Old]].\n");
      await writeFile(join(testVaultPath, ".hidden.md"), "See [[Old]].\n");
      await writeFile(join(testVaultPath, "secret/custom.md"), "See [[Old]].\n");

      // Symlink boundaries: outside file/dir, restricted dir, excluded dir, dangling, circular.
      await writeFile(join(outsideDir, "escape.md"), "See [[Old]].\n");
      await writeFile(join(outsideDir, "Old.md"), "# Outside dup\n");
      await symlink(join(outsideDir, "escape.md"), join(testVaultPath, "escape-link.md"));
      await symlink(outsideDir, join(testVaultPath, "escape-dir"));
      await symlink(join(testVaultPath, ".git"), join(testVaultPath, "git-link"));
      await symlink(join(testVaultPath, "Archive"), join(testVaultPath, "archive-link"));
      await symlink(join(testVaultPath, "missing-target.md"), join(testVaultPath, "dangling.md"));
      await symlink(testVaultPath, join(testVaultPath, "loop-link"));

      const customFs = new FileSystemService(
        testVaultPath,
        new PathFilter({ ignoredPatterns: ["secret/**"] })
      );

      const result = await customFs.moveNote(
        { oldPath: join(testVaultPath, "notes/Old.md"), newPath: join(testVaultPath, "notes/New.md") },
        ["Archive"]
      );

      expect(result.success).toBe(true);
      expect(result.oldPath).toBe("notes/Old.md");
      expect(result.newPath).toBe("notes/New.md");
      expect(result.linkedFrom).toEqual(["visible.md"]);
      expect(result.ambiguousLinksSkipped).toBeUndefined();
      expect(result.backlinkScanIncomplete).toBeUndefined();

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(testVaultPath);
      expect(serialized).not.toContain(outsideDir);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  test("failed move_note does not return linkedFrom and move_file remains unchanged", async () => {
    await writeFile(join(testVaultPath, "Old.md"), "# Old\n");
    await writeFile(join(testVaultPath, "ref.md"), "See [[Old]].\n");

    const failed = await fileSystem.moveNote({ oldPath: "missing.md", newPath: "New.md" });
    expect(failed.success).toBe(false);
    expect(failed.linkedFrom).toBeUndefined();

    const movedFile = await fileSystem.moveFile({
      oldPath: "Old.md",
      newPath: "Moved.md",
      confirmOldPath: "Old.md",
      confirmNewPath: "Moved.md",
    });
    expect(movedFile.success).toBe(true);
    expect(movedFile.linkedFrom).toBeUndefined();
    expect(movedFile.ambiguousLinksSkipped).toBeUndefined();
  });
});
