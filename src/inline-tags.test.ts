import { test, expect, beforeEach, afterEach } from "vitest";
import { FileSystemService } from "./filesystem.js";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "path";
import { tmpdir } from "os";

let testVaultPath: string;
let fileSystem: FileSystemService;

beforeEach(async () => {
  testVaultPath = await mkdtemp(join(tmpdir(), "mcpvault-tags-"));
  fileSystem = new FileSystemService(testVaultPath);
});

afterEach(async () => {
  await rm(testVaultPath, { recursive: true, force: true });
});

async function inlineTags(body: string): Promise<string[]> {
  await writeFile(join(testVaultPath, "note.md"), body);
  return (await fileSystem.manageTags({ path: "note.md", operation: "list" })).tags;
}

test("inline tags may use letters and combining marks of any script", async () => {
  // "cafe\u0301" is the decomposed (NFD) spelling of "café"
  const body = "#café #über-uns #projet/été #काम #বাংলা #Москва #日本語 #cafe\u0301 #می\u200Cروم";

  expect(await inlineTags(body)).toEqual([
    "café", "über-uns", "projet/été", "काम", "বাংলা", "Москва", "日本語", "cafe\u0301", "می\u200Cروم"
  ]);
});

test("non-ASCII inline tags are counted across the vault, ignoring case", async () => {
  await writeFile(join(testVaultPath, "a.md"), "#Été #काम");
  await writeFile(join(testVaultPath, "b.md"), "---\ntags: [été]\n---\n\ntext");

  expect(await fileSystem.listAllTags()).toEqual([
    { tag: "été", count: 2 },
    { tag: "काम", count: 1 }
  ]);
});

test("inline tags need at least one non-numeric character", async () => {
  const body = "#1984 #१९८४ #y1984 #2024goals #2024/goals #_draft #-later";

  expect(await inlineTags(body)).toEqual(["y1984", "2024goals", "2024/goals", "_draft", "-later"]);
});

test("inline tags may contain emoji", async () => {
  const body = "#🚀 #idea💡 #👩‍💻 #👍🏽 #🇧🇩 #❤️ #1️⃣";

  expect(await inlineTags(body)).toEqual(["🚀", "idea💡", "👩‍💻", "👍🏽", "🇧🇩", "❤️", "1️⃣"]);
});

test("punctuation ends a tag and a keycap # is not one", async () => {
  const body = "#done, #next. #later) #ask? #wip: #x|y #a`b #c→d #️⃣ # heading";

  expect(await inlineTags(body)).toEqual(["done", "next", "later", "ask", "wip", "x", "a", "c"]);
});
