/**
 * Cache-busting token for /styles/* and /client/* URLs.
 *
 * Those routes send a long public cache-control, and Cloudflare keeps the
 * old copy for hours after a deploy. The layout appends `?v=<token>` to
 * every stylesheet and client-script URL, so a change to any file under
 * src/styles or src/client produces a URL no cache has seen. Computed once
 * at startup from the file contents, so it changes only when they do.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

function collect(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collect(path, out);
    else if (entry.isFile()) out.push(path);
  }
}

export function computeAssetVersion(dirs: string[]): string {
  const hash = createHash("sha256");
  for (const dir of dirs) {
    const files: string[] = [];
    collect(dir, files);
    for (const file of files) {
      hash.update(file.slice(dir.length));
      hash.update(readFileSync(file));
    }
  }
  return hash.digest("hex").slice(0, 10);
}

const srcDir = join(import.meta.dir, "..");

export const assetVersion: string = computeAssetVersion([join(srcDir, "styles"), join(srcDir, "client")]);

/** Appends the cache-busting token to a site-relative asset URL. */
export function versionedAsset(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}v=${assetVersion}`;
}
