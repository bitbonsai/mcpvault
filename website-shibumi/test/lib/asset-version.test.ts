import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetVersion, computeAssetVersion, versionedAsset } from "../../src/lib/asset-version";

describe("asset version", () => {
  test("changes when a file changes and is stable otherwise", async () => {
    const dir = await mkdtemp(join(tmpdir(), "asset-version-"));
    try {
      await writeFile(join(dir, "a.css"), "a{}");
      const first = computeAssetVersion([dir]);
      expect(computeAssetVersion([dir])).toBe(first);
      await writeFile(join(dir, "a.css"), "a{color:red}");
      expect(computeAssetVersion([dir])).not.toBe(first);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("versionedAsset appends the token", () => {
    expect(versionedAsset("/styles/home.css")).toBe(`/styles/home.css?v=${assetVersion}`);
    expect(assetVersion).toMatch(/^[0-9a-f]{10}$/);
  });
});
