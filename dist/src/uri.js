/**
 * Generates an Obsidian URI that opens a note by its absolute path, in the
 * documented form obsidian://open?path=<encoded absolute path>.
 *
 * The earlier obsidian:///<path> shorthand produced four slashes for POSIX
 * vaults (the path already starts with "/"), and doubled or percent-encoded
 * separators for vaults at a drive or filesystem root (#283). Encoding the
 * whole path as one query value avoids both.
 *
 * @param vaultPath - The absolute path to the vault root
 * @param notePath - The relative path to the note within the vault
 * @returns A properly encoded Obsidian URI
 */
export function generateObsidianUri(vaultPath, notePath) {
    // Forward slashes throughout, and no trailing separator on the vault root,
    // so "/", "Z:\\" and "C:\\vault" all join cleanly.
    let root = vaultPath.replace(/\\/g, '/');
    while (root.endsWith('/'))
        root = root.slice(0, -1);
    let cleanPath = notePath.replace(/\\/g, '/');
    while (cleanPath.startsWith('/'))
        cleanPath = cleanPath.slice(1);
    // Obsidian resolves the note without its .md extension.
    const absolutePath = `${root}/${cleanPath}`.replace(/\.md$/, '');
    return `obsidian://open?path=${encodeURIComponent(absolutePath)}`;
}
