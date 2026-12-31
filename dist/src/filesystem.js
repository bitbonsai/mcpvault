import { join, resolve, relative, dirname, extname, isAbsolute, posix, sep } from 'path';
import { homedir } from 'os';
import { readdir, stat, readFile, writeFile, open, unlink, mkdir, access, rename, copyFile, link, chmod } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import trash from 'trash';
import { FrontmatterHandler } from './frontmatter.js';
import { PathFilter } from './pathfilter.js';
import { generateObsidianUri } from './uri.js';
import { buildMoveTargetSpec, classifyNoteLinks, isMarkdownFile, rewriteLinks } from './wikilink/backlinks.js';
/**
 * True when `target` is `vault` or sits inside it. A cross-drive target on
 * Windows makes `relative()` return an absolute path ("D:\\x"), which a plain
 * `startsWith('..')` check misses. `pathImpl` lets tests pass `path.win32`.
 */
export function isInsideVault(vault, target, pathImpl = { relative, isAbsolute, sep }) {
    const rel = pathImpl.relative(vault, target);
    return rel !== '..' && !rel.startsWith('..' + pathImpl.sep) && !pathImpl.isAbsolute(rel);
}
/**
 * Map a filesystem write failure to a clear, accurate Error.
 *
 * Classifies by the Node error `code`, NOT by message substring. The old
 * substring matching (`message.includes('space')`) mislabeled any error whose
 * message merely contained "space" as a disk-full error, producing false
 * "No space left on device" reports (#109). Errors we threw ourselves with a
 * meaningful message (no `code`) pass through unchanged.
 */
export function classifyWriteError(error, path) {
    const code = error instanceof Error ? error.code : undefined;
    switch (code) {
        case 'ENOSPC':
            return new Error(`No space left on device: ${path}`);
        case 'EACCES':
        case 'EPERM':
            return new Error(`Permission denied: ${path}`);
        case 'EROFS':
            return new Error(`Read-only filesystem: ${path}`);
    }
    // No filesystem code: an error we raised with a clear message (path
    // traversal, validation, etc.). Preserve it as-is.
    if (error instanceof Error && !code) {
        return error;
    }
    return new Error(`Failed to write file: ${path} - ${error instanceof Error ? error.message : 'Unknown error'}`);
}
/**
 * Strip an ATX heading's optional closing sequence of #s per CommonMark: it
 * must be preceded by a space (or the text is nothing but #s, i.e. an empty
 * heading with a closer and no content) and followed only by trailing spaces
 * (already removed by the caller's trim). A closer with no preceding space
 * (e.g. "Heading###") is not a valid closer and stays as literal text.
 */
function stripAtxClosingSequence(text) {
    const withPrecedingSpace = /^(.*[ \t])#+$/.exec(text);
    if (withPrecedingSpace) {
        return withPrecedingSpace[1].replace(/[ \t]+$/, '');
    }
    if (/^#+$/.test(text)) {
        return '';
    }
    return text;
}
const VALID_WRITE_MODES = new Set(['overwrite', 'append', 'prepend']);
const VALID_TRASH_MODES = new Set(['none', 'local', 'system']);
const VALID_TAG_OPERATIONS = new Set(['add', 'remove', 'list']);
const INLINE_TAG_REGEX = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_/\-]*)/g;
export function normalizeSubtree(path) {
    const relativePath = path.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const normalizedPath = posix.normalize(relativePath);
    if (normalizedPath === '.')
        return '';
    return normalizedPath.endsWith('/') ? normalizedPath.slice(0, -1) : normalizedPath;
}
function isExcludedSubtree(relativePath, normalizedExcludes) {
    return normalizedExcludes.some(ex => relativePath === ex || relativePath.startsWith(`${ex}/`));
}
function isPermissionError(error) {
    const code = error?.code;
    return code === 'EACCES' || code === 'EPERM';
}
function extractFrontmatterTags(frontmatter) {
    const raw = frontmatter?.tags;
    if (Array.isArray(raw)) {
        return raw.filter((t) => typeof t === 'string' && t.trim() !== '').map(t => t.trim());
    }
    if (typeof raw === 'string') { // "tags: a, b" is two tags: a tag has no spaces or commas
        return raw.split(/[\s,]+/).filter(Boolean);
    }
    return [];
}
function extractInlineTags(content) {
    const tags = [];
    INLINE_TAG_REGEX.lastIndex = 0;
    let match;
    while ((match = INLINE_TAG_REGEX.exec(content)) !== null) {
        tags.push(match[1]);
    }
    return tags;
}
// Check each existing prefix so a link to a hidden directory cannot be
// disguised by an ordinary filename below it. Keep the first external root
// for links into hidden descendants, even from a deeper subdirectory.
export function isAllowedLinkTarget(vault, candidate, target, filter, requireNote) {
    let prefix = vault;
    let rootPath = '';
    for (const part of relative(vault, candidate).split(sep)) {
        prefix = join(prefix, part);
        const resolved = realpathSync.native(prefix);
        if (isInsideVault(vault, resolved)) {
            if (!filter.isAllowedForListing(relative(vault, resolved)))
                return false;
        }
        else {
            if (!filter.isAllowedExternalTarget(resolved, { rootPath }))
                return false;
            if (!rootPath)
                rootPath = resolved;
        }
    }
    if (!isInsideVault(vault, target)) {
        return filter.isAllowedExternalTarget(target, { requireNote, rootPath });
    }
    const rel = relative(vault, target);
    return requireNote ? filter.isAllowedNote(rel) : filter.isAllowedForListing(rel);
}
export class FileSystemService {
    vaultPath;
    followSymlinks;
    frontmatterHandler;
    pathFilter;
    // shortcut: instance-local locks only, add cross-process coordination if shared-vault writers need it.
    writeChains = new Map();
    // The vault path as the user wrote it, resolved but not through symlinks.
    // Absolute paths built from it must still be recognized as inside the vault.
    lexicalVaultPath;
    constructor(vaultPath, pathFilter, frontmatterHandler, options) {
        this.vaultPath = vaultPath;
        const resolved = resolve(vaultPath);
        this.followSymlinks = options?.followSymlinks ?? false;
        this.lexicalVaultPath = resolved;
        try {
            // native returns the on-disk name (case, Unicode folding, Windows 8.3
            // short names expanded), matching what resolvePath compares against.
            this.vaultPath = realpathSync.native(resolved);
        }
        catch {
            // Vault path doesn't exist yet or is inaccessible; fall back to lexical resolution
            this.vaultPath = resolved;
        }
        this.pathFilter = pathFilter || new PathFilter();
        this.frontmatterHandler = frontmatterHandler || new FrontmatterHandler();
    }
    /**
     * Normalize an incoming path to be vault-relative. Strips the vault path
     * prefix when a caller passes an absolute path inside the vault
     * (e.g. "/Users/me/vault/wiki/note.md" -> "wiki/note.md"). Bare "/" maps to
     * the vault root; other absolute paths stay absolute so resolvePath()
     * rejects them as outside the vault (#311).
     */
    normalizePath(inputPath) {
        if (!inputPath)
            return '';
        let p = inputPath.trim();
        if (p === '/')
            return '';
        // Expand ~ to home directory so "~/vault/note.md" can be matched
        if (p.startsWith('~/') || p === '~') {
            p = p.replace('~', homedir());
        }
        // Normalize path separators for cross-platform comparison (Windows backslashes)
        const normalized = p.replace(/\\/g, '/');
        // Strip vault path prefix so absolute paths inside the vault (including
        // through a symlinked vault parent like /var -> /private/var) resolve cleanly.
        for (const vault of [this.vaultPath, this.lexicalVaultPath]) {
            // Drop a trailing separator (e.g. Windows drive root "Z:/" or POSIX "/").
            const raw = vault.replace(/\\/g, '/');
            const vaultPrefix = raw.endsWith('/') ? raw.slice(0, -1) : raw;
            if (normalized.startsWith(vaultPrefix + '/')) {
                return normalized.slice(vaultPrefix.length + 1);
            }
            if (normalized === vaultPrefix) {
                return '';
            }
        }
        return p;
    }
    resolvePath(relativePath, returnCanonicalTarget = false, mutation = returnCanonicalTarget) {
        const normalizedPath = this.normalizePath(relativePath);
        // A drive-qualified or still-absolute path ("C:/outside/x.md") is not
        // vault-relative; joining it would nest the drive inside the vault path.
        if (/^[a-zA-Z]:/.test(normalizedPath) || isAbsolute(normalizedPath)) {
            throw new Error(`Path traversal not allowed: ${relativePath}. Paths must be within the vault directory.`);
        }
        const fullPath = resolve(join(this.vaultPath, normalizedPath));
        // Security check: ensure path is within vault (lexical)
        if (!isInsideVault(this.vaultPath, fullPath)) {
            throw new Error(`Path traversal not allowed: ${relativePath}. Paths must be within the vault directory.`);
        }
        // Moves and deletes operate on the directory entry itself. A link inside
        // an external directory can point back into the vault.
        if (mutation && !returnCanonicalTarget && fullPath !== this.vaultPath) {
            this.resolvePath(relative(this.vaultPath, dirname(fullPath)), false, true);
        }
        // Walk missing parents to the nearest existing ancestor, without following dangling links.
        let candidate = fullPath;
        while (true) {
            try {
                // The JS realpathSync keeps names as typed: on Windows GIT~1 stays GIT~1
                // instead of .git, and on macOS node_moduleſ stays as typed though APFS
                // opens node_modules. native returns the on-disk name the deny-list needs.
                const realPath = realpathSync.native(candidate);
                const target = resolve(realPath, relative(candidate, fullPath));
                if (!mutation && this.followSymlinks && realPath !== candidate) {
                    const requireNote = returnCanonicalTarget || this.pathFilter.isAllowedNote(normalizedPath);
                    if (!isAllowedLinkTarget(this.vaultPath, candidate, target, this.pathFilter, requireNote)) {
                        throw new Error(`Access denied: ${relativePath}. The resolved target is restricted.`);
                    }
                    return returnCanonicalTarget ? target : fullPath;
                }
                if (!isInsideVault(this.vaultPath, realPath)) {
                    throw new Error(`Symlink target is outside vault: ${relativePath}. Symbolic links must resolve to a path within the vault directory.`);
                }
                // Apply the deny-list to the real target too, so an in-vault alias
                // (e.g. gitlink -> .git) cannot reach restricted paths.
                const targetRelative = relative(this.vaultPath, target);
                if (returnCanonicalTarget) {
                    if (!isInsideVault(this.vaultPath, target)) {
                        throw new Error(`Path traversal not allowed: ${relativePath}. Paths must be within the vault directory.`);
                    }
                    if (!this.pathFilter.isAllowedNote(targetRelative)) {
                        throw new Error(`Access denied: ${relativePath}. The resolved target is restricted.`);
                    }
                    return target;
                }
                // A restricted lexical path is left to the caller's own check and message.
                // A note alias (a.md -> LICENSE) must also land on a note.
                if (targetRelative &&
                    this.pathFilter.isAllowedForListing(normalizedPath) &&
                    (!this.pathFilter.isAllowedForListing(targetRelative) ||
                        (this.pathFilter.isAllowedNote(normalizedPath) && !this.pathFilter.isAllowedNote(targetRelative)))) {
                    throw new Error(`Access denied: ${relativePath}. The resolved target is restricted.`);
                }
                break;
            }
            catch (err) {
                if (!(err instanceof Error) || !('code' in err))
                    throw err;
                if (err.code === 'ENOENT') {
                    try {
                        if (lstatSync(candidate).isSymbolicLink()) {
                            throw new Error(`Cannot resolve symlink: ${relativePath}. Symbolic links must point to an existing path within the vault.`);
                        }
                    }
                    catch (linkError) {
                        if (!(linkError instanceof Error) || !('code' in linkError) || linkError.code !== 'ENOENT') {
                            throw linkError;
                        }
                    }
                    const parent = dirname(candidate);
                    if (candidate === this.vaultPath || parent === candidate)
                        throw err;
                    candidate = parent;
                }
                else if (err.code === 'ELOOP') {
                    throw new Error(`Circular symlink detected: ${relativePath}. The symbolic link chain forms a loop.`);
                }
                else if (err.code === 'EACCES' || err.code === 'EPERM') {
                    throw new Error(`Permission denied resolving symlink: ${relativePath}. Cannot verify the symbolic link target is within the vault.`);
                }
                else {
                    throw err;
                }
            }
        }
        return fullPath;
    }
    async withPathLock(path, fn) {
        const fullPath = this.resolvePath(path, true);
        const previous = this.writeChains.get(fullPath) ?? Promise.resolve();
        let release;
        const current = new Promise((resolve) => { release = resolve; });
        this.writeChains.set(fullPath, current);
        await previous;
        try {
            return await fn(fullPath);
        }
        finally {
            release();
            if (this.writeChains.get(fullPath) === current) {
                this.writeChains.delete(fullPath);
            }
        }
    }
    async atomicWrite(fullPath, content, path, existingOnly = false) {
        let mode;
        try {
            const target = await stat(fullPath);
            if (!target.isFile()) {
                throw new Error(`Cannot write non-regular file: ${path || '/'}`);
            }
            mode = target.mode & 0o777;
            await access(fullPath, constants.W_OK);
        }
        catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT')
                throw error;
        }
        if (existingOnly && mode === undefined)
            throw new Error('Referrer disappeared');
        if (!existingOnly)
            await mkdir(dirname(fullPath), { recursive: true });
        const tmpPath = join(dirname(fullPath), `.mcpvault-${randomUUID()}.tmp`);
        const file = await open(tmpPath, 'wx', mode ?? 0o666);
        try {
            try {
                await file.writeFile(content, 'utf-8');
                // Creation applies umask; existing notes must retain their exact permissions.
                if (mode !== undefined)
                    await file.chmod(mode);
                await file.sync();
            }
            finally {
                await file.close();
            }
            if (existingOnly && (!lstatSync(fullPath).isFile() || this.resolvePath(path, true) !== fullPath)) {
                throw new Error('Referrer changed during update');
            }
            await rename(tmpPath, fullPath);
        }
        catch (error) {
            try {
                await unlink(tmpPath);
            }
            catch { /* best effort */ }
            throw error;
        }
    }
    async isExistingDirectory(fullPath) {
        try {
            return (await stat(fullPath)).isDirectory();
        }
        catch {
            return false;
        }
    }
    async readNote(path) {
        path = this.normalizePath(path);
        const fullPath = this.resolvePath(path);
        if (!this.pathFilter.isAllowed(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        // Check if the path is a directory first
        const isDir = await this.isDirectory(path);
        if (isDir) {
            throw new Error(`Cannot read directory as file: ${path}. Use list_directory tool instead.`);
        }
        if (!this.pathFilter.isAllowedNote(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        try {
            const content = await readFile(fullPath, 'utf-8');
            return this.frontmatterHandler.parse(content);
        }
        catch (error) {
            if (error instanceof Error && 'code' in error) {
                if (error.code === 'ENOENT') {
                    throw new Error(`File not found: ${path}. Use list_directory to see available files, or check the path spelling.`);
                }
                if (error.code === 'EACCES') {
                    throw new Error(`Permission denied: ${path}. The file exists but cannot be read due to filesystem permissions.`);
                }
                if (error.code === 'EISDIR') {
                    throw new Error(`Cannot read directory as file: ${path}. Use list_directory tool instead.`);
                }
            }
            throw new Error(`Failed to read file: ${path} - ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }
    async writeNote(params) {
        const { content, frontmatter, mode = 'overwrite' } = params;
        const path = this.normalizePath(params.path);
        if (!VALID_WRITE_MODES.has(mode)) {
            throw new Error(`Invalid write mode: ${String(mode)}. Must be 'overwrite', 'append', or 'prepend'.`);
        }
        if (!this.pathFilter.isAllowedNote(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        // Validate content is a defined string to prevent writing literal "undefined"
        if (content === undefined || content === null) {
            throw new Error(`Content is required for writing a note: ${path}. The content parameter must be a string.`);
        }
        // Validate frontmatter if provided
        if (frontmatter) {
            const validation = this.frontmatterHandler.validate(frontmatter);
            if (!validation.isValid) {
                throw new Error(`Invalid frontmatter: ${validation.errors.join(', ')}`);
            }
        }
        // Serialize the read-modify-write against concurrent writers of the same file,
        // and replace the file atomically so a torn/partial file is never observed.
        return this.withPathLock(path, async (fullPath) => {
            try {
                let finalContent;
                if (mode === 'overwrite') {
                    // Original behavior - replace entire content
                    finalContent = frontmatter
                        ? this.frontmatterHandler.stringify(frontmatter, content)
                        : content;
                }
                else {
                    // For append/prepend, read existing raw bytes so untouched frontmatter/BOM stays intact
                    let existingRaw;
                    try {
                        existingRaw = await readFile(fullPath, 'utf-8');
                    }
                    catch (error) {
                        if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT')
                            throw error;
                        // File doesn't exist, treat as overwrite
                        finalContent = frontmatter
                            ? this.frontmatterHandler.stringify(frontmatter, content)
                            : content;
                    }
                    if (existingRaw !== undefined) {
                        if (!frontmatter && mode === 'append') {
                            finalContent = existingRaw + content;
                        }
                        else {
                            const existingNote = this.frontmatterHandler.parse(existingRaw);
                            if (!frontmatter && mode === 'prepend' && existingRaw.endsWith(existingNote.content)) {
                                const header = existingRaw.slice(0, existingRaw.length - existingNote.content.length);
                                finalContent = header + content + existingNote.content;
                            }
                            else {
                                // Merge frontmatter if provided
                                const mergedFrontmatter = frontmatter
                                    ? { ...existingNote.frontmatter, ...frontmatter }
                                    : existingNote.frontmatter;
                                const mergedContent = mode === 'append'
                                    ? existingNote.content + content
                                    : content + existingNote.content;
                                if (existingNote.matter && existingNote.matter.trim() !== '') {
                                    // Preserve raw formatting for unmodified fields by only applying explicit updates
                                    finalContent = this.frontmatterHandler.preserveStringify(existingNote.matter, frontmatter || {}, mergedContent);
                                }
                                else {
                                    finalContent = this.frontmatterHandler.stringify(mergedFrontmatter, mergedContent);
                                }
                            }
                        }
                    }
                }
                await this.atomicWrite(fullPath, finalContent, path);
            }
            catch (error) {
                throw classifyWriteError(error, path);
            }
        });
    }
    async patchNote(params) {
        const { oldString, newString, replaceAll = false } = params;
        const path = this.normalizePath(params.path);
        if (!this.pathFilter.isAllowedNote(path)) {
            return {
                success: false,
                path,
                message: `Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        // Validate that strings are not empty
        if (!oldString || oldString.trim() === '') {
            return {
                success: false,
                path,
                message: 'oldString cannot be empty'
            };
        }
        if (newString === undefined || newString === null) {
            return {
                success: false,
                path,
                message: 'newString is required'
            };
        }
        // Validate that oldString and newString are different
        if (oldString === newString) {
            return {
                success: false,
                path,
                message: 'oldString and newString must be different'
            };
        }
        try {
            return await this.withPathLock(path, async (fullPath) => {
                const note = await this.readNote(fullPath);
                // Get the full content with frontmatter
                const fullContent = note.originalContent;
                // Count occurrences of oldString
                const occurrences = fullContent.split(oldString).length - 1;
                if (occurrences === 0) {
                    return {
                        success: false,
                        path,
                        message: `String not found in note: "${oldString.substring(0, 50)}${oldString.length > 50 ? '...' : ''}"`,
                        matchCount: 0
                    };
                }
                // If not replaceAll and multiple occurrences exist, fail
                if (!replaceAll && occurrences > 1) {
                    return {
                        success: false,
                        path,
                        message: `Found ${occurrences} occurrences of the string. Use replaceAll=true to replace all occurrences, or provide a more specific string to match exactly one occurrence.`,
                        matchCount: occurrences
                    };
                }
                // Perform the replacement
                // Use a replacer function so newString is inserted literally,
                // without $ replacement pattern expansion ($$, $&, $`, $')
                const updatedContent = replaceAll
                    ? fullContent.split(oldString).join(newString)
                    : fullContent.replace(oldString, () => newString);
                // Write the updated content atomically
                await this.atomicWrite(fullPath, updatedContent, path);
                return {
                    success: true,
                    path,
                    message: `Successfully replaced ${replaceAll ? occurrences : 1} occurrence${occurrences > 1 ? 's' : ''}`,
                    matchCount: occurrences
                };
            });
        }
        catch (error) {
            return {
                success: false,
                path,
                message: `Failed to patch note: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }
    async listDirectory(path = '') {
        // Normalize path: treat '.' as root directory, strip vault prefix
        const normalizedPath = path === '.' ? '' : this.normalizePath(path);
        const fullPath = this.resolvePath(normalizedPath);
        try {
            const entries = await readdir(fullPath, { withFileTypes: true });
            const files = [];
            const directories = [];
            for (const entry of entries) {
                const entryPath = normalizedPath ? `${normalizedPath}/${entry.name}` : entry.name;
                if (!this.pathFilter.isAllowedForListing(entryPath)) {
                    continue;
                }
                if (entry.isSymbolicLink()) {
                    // Keep the vault-relative name when listing an allowed target.
                    try {
                        const entryFullPath = join(fullPath, entry.name);
                        const realPath = realpathSync.native(entryFullPath);
                        if (this.followSymlinks) {
                            const requireNote = this.pathFilter.isAllowedNote(entryPath);
                            if (!isAllowedLinkTarget(this.vaultPath, entryFullPath, realPath, this.pathFilter, requireNote))
                                continue;
                        }
                        else if (!isInsideVault(this.vaultPath, realPath) ||
                            (realPath !== this.vaultPath && !this.pathFilter.isAllowedForListing(relative(this.vaultPath, realPath)))) {
                            continue;
                        }
                        const targetStat = await stat(entryFullPath);
                        if (targetStat.isDirectory()) {
                            directories.push(entry.name);
                        }
                        else if (targetStat.isFile()) {
                            files.push(entry.name);
                        }
                    }
                    catch {
                        continue; // Broken/circular/inaccessible symlink, skip silently
                    }
                }
                else if (entry.isDirectory()) {
                    directories.push(entry.name);
                }
                else if (entry.isFile()) {
                    files.push(entry.name);
                }
            }
            return {
                files: files.sort(),
                directories: directories.sort()
            };
        }
        catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('not found') || error.message.includes('ENOENT')) {
                    throw new Error(`Directory not found: ${path}. Use list_directory with no path or '/' to see root folders.`);
                }
                if (error.message.includes('permission') || error.message.includes('access')) {
                    throw new Error(`Permission denied: ${path}. The directory exists but cannot be read due to filesystem permissions.`);
                }
                if (error.message.includes('not a directory') || error.message.includes('ENOTDIR')) {
                    throw new Error(`Not a directory: ${path}. This path points to a file, not a folder. Use read_note to read files.`);
                }
            }
            throw new Error(`Failed to list directory: ${path} - ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }
    async exists(path) {
        path = this.normalizePath(path);
        const fullPath = this.resolvePath(path);
        if (!this.pathFilter.isAllowed(path)) {
            return false;
        }
        try {
            await access(fullPath, constants.F_OK);
            return true;
        }
        catch {
            return false;
        }
    }
    async isDirectory(path) {
        path = this.normalizePath(path);
        const fullPath = this.resolvePath(path);
        if (!this.pathFilter.isAllowed(path)) {
            return false;
        }
        try {
            const stats = await stat(fullPath);
            return stats.isDirectory();
        }
        catch {
            return false;
        }
    }
    async deleteNote(params) {
        const { trashMode = 'none' } = params;
        const path = this.normalizePath(params.path);
        const confirmPath = this.normalizePath(params.confirmPath);
        if (!VALID_TRASH_MODES.has(trashMode)) {
            return {
                success: false,
                path,
                message: `Invalid trashMode: ${String(trashMode)}. Must be 'none', 'local', or 'system'.`
            };
        }
        // Confirmation check - paths must match exactly
        if (path !== confirmPath) {
            return {
                success: false,
                path: path,
                message: "Deletion cancelled: confirmation path does not match. For safety, both 'path' and 'confirmPath' must be identical."
            };
        }
        const fullPath = this.resolvePath(path, false, true);
        if (!this.pathFilter.isAllowed(path)) {
            return {
                success: false,
                path: path,
                message: `Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        try {
            // Check if it's a directory first (can't delete directories with this method)
            const isDir = await this.isDirectory(path);
            if (isDir) {
                return {
                    success: false,
                    path: path,
                    message: `Cannot delete: ${path} is not a file`
                };
            }
            if (!this.pathFilter.isAllowedNote(path)) {
                return {
                    success: false,
                    path: path,
                    message: `Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
                };
            }
            if (trashMode === 'local') {
                const trashDir = join(this.vaultPath, '.trash');
                const trashPath = resolve(trashDir, path);
                if (!isInsideVault(trashDir, trashPath)) {
                    return {
                        success: false,
                        path: path,
                        message: `Access denied: ${path}. Trash destination must stay within .trash.`
                    };
                }
                this.resolvePath(relative(this.vaultPath, dirname(trashPath)), false, true);
                // Ensure trash directory exists
                await mkdir(dirname(trashPath), { recursive: true });
                // Handle collisions by appending a timestamp while preserving any note extension
                let finalTrashPath = trashPath;
                try {
                    await access(finalTrashPath, constants.F_OK);
                    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                    const ext = extname(path);
                    const base = ext ? path.slice(0, -ext.length) : path;
                    finalTrashPath = resolve(trashDir, `${base}-${timestamp}${ext}`);
                }
                catch {
                    // File does not exist in trash, no collision
                }
                await rename(fullPath, finalTrashPath);
                return {
                    success: true,
                    path: path,
                    message: `Successfully moved note to vault trash: ${path}`
                };
            }
            if (trashMode === 'system') {
                await trash(fullPath, { glob: false });
                return {
                    success: true,
                    path: path,
                    message: `Successfully moved note to system trash: ${path}`
                };
            }
            // Perform the deletion using Node.js native API
            await unlink(fullPath);
            return {
                success: true,
                path: path,
                message: `Successfully deleted note: ${path}. This action cannot be undone.`
            };
        }
        catch (error) {
            if (error instanceof Error && 'code' in error) {
                if (error.code === 'ENOENT') {
                    return {
                        success: false,
                        path: path,
                        message: `File not found: ${path}. Use list_directory to see available files.`
                    };
                }
                if (error.code === 'EACCES') {
                    return {
                        success: false,
                        path: path,
                        message: `Permission denied: ${path}. The file exists but cannot be deleted due to filesystem permissions.`
                    };
                }
            }
            return {
                success: false,
                path: path,
                message: `Failed to delete file: ${path} - ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }
    async moveNote(params, excludePaths) {
        const { overwrite = false } = params;
        const oldPath = this.normalizePath(params.oldPath);
        const newPath = this.normalizePath(params.newPath);
        if (!this.pathFilter.isAllowed(oldPath)) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Access denied: ${oldPath}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        if (!this.pathFilter.isAllowed(newPath)) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Access denied: ${newPath}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        const oldFullPath = this.resolvePath(oldPath, false, true);
        const newFullPath = this.resolvePath(newPath, false, true);
        // Directories fall through to the directory errors below.
        for (const [path, fullPath] of [[oldPath, oldFullPath], [newPath, newFullPath]]) {
            if (!this.pathFilter.isAllowedNote(path) && !(await this.isExistingDirectory(fullPath))) {
                return {
                    success: false,
                    oldPath,
                    newPath,
                    message: `Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
                };
            }
        }
        if (oldFullPath === newFullPath) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Source and target paths are the same: ${oldPath}. Please provide a different target path.`
            };
        }
        const sourceDirectoryResult = {
            success: false,
            oldPath,
            newPath,
            message: `Source path is a directory: ${oldPath}. Please provide a file path.`
        };
        const targetDirectoryResult = {
            success: false,
            oldPath,
            newPath,
            message: `Target path is a directory: ${newPath}. Please provide a file path.`
        };
        const sourceMissingResult = {
            success: false,
            oldPath,
            newPath,
            message: `Source file not found: ${oldPath}. Use list_directory to see available files.`
        };
        try {
            let content;
            try {
                content = await readFile(oldFullPath, 'utf-8');
            }
            catch (error) {
                if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
                    return sourceMissingResult;
                }
                if (error instanceof Error && 'code' in error && error.code === 'EISDIR') {
                    return sourceDirectoryResult;
                }
                throw error;
            }
            // Create directories if needed
            await mkdir(dirname(newFullPath), { recursive: true });
            // Write to new location, checking for existing file atomically if !overwrite
            try {
                if (overwrite) {
                    await writeFile(newFullPath, content, 'utf-8');
                }
                else {
                    // wx flag: write exclusive - fails if file exists
                    await writeFile(newFullPath, content, { encoding: 'utf-8', flag: 'wx' });
                }
            }
            catch (error) {
                if (error instanceof Error && 'code' in error) {
                    if (error.code === 'EISDIR') {
                        return targetDirectoryResult;
                    }
                    // Inspect only after a failed write; these codes also cover Windows directories.
                    if (error.code === 'EEXIST' || error.code === 'EPERM' || error.code === 'EACCES') {
                        try {
                            if ((await stat(newFullPath)).isDirectory()) {
                                return targetDirectoryResult;
                            }
                        }
                        catch {
                            // Preserve the write error if the target changed or cannot be inspected.
                        }
                    }
                    if (error.code === 'EEXIST') {
                        return {
                            success: false,
                            oldPath,
                            newPath,
                            message: `Target file already exists: ${newPath}. Use overwrite=true to replace it.`
                        };
                    }
                }
                throw error;
            }
            try {
                const sourceMode = (await stat(oldFullPath)).mode & 0o777;
                await chmod(newFullPath, sourceMode);
            }
            catch {
                // Best effort on non-POSIX filesystems
            }
            // Delete the source file
            await unlink(oldFullPath);
            const canonicalOldPath = relative(this.vaultPath, oldFullPath).replace(/\\/g, '/');
            let scan;
            try {
                const canonicalNewPath = relative(this.vaultPath, this.resolvePath(newPath, true)).replace(/\\/g, '/');
                scan = await this.findBacklinksForMove(canonicalOldPath, canonicalNewPath, excludePaths, params.updateLinks === true);
            }
            catch {
                const oldFilename = canonicalOldPath.slice(canonicalOldPath.lastIndexOf('/') + 1);
                scan = {
                    linkedFrom: [],
                    ambiguousLinksSkipped: [],
                    incomplete: true,
                    unreadableDirs: 0,
                    unreadableFiles: 0,
                    oldFilename,
                };
            }
            const notes = [];
            if (scan.linksUpdated?.length)
                notes.push(`updated links in ${scan.linksUpdated.length} note(s)`);
            if (scan.linkUpdateFailures?.length)
                notes.push('some link updates failed (linkUpdateFailures); do not retry the move');
            if (scan.linkedFrom.length > 0) {
                const n = scan.linkedFrom.length;
                notes.push(`${n} ${n === 1 ? 'note still links' : 'notes still link'} to the old path (linkedFrom)`);
            }
            if (scan.ambiguousLinksSkipped.length > 0) {
                const n = scan.ambiguousLinksSkipped.length;
                notes.push(`skipped ambiguous bare links in ${n} ${n === 1 ? 'note' : 'notes'} (ambiguousLinksSkipped) because another note is still named ${scan.oldFilename}`);
            }
            if (scan.incomplete) {
                const skipped = [];
                if (scan.unreadableDirs > 0) {
                    skipped.push(`${scan.unreadableDirs} unreadable ${scan.unreadableDirs === 1 ? 'directory' : 'directories'}`);
                }
                if (scan.unreadableFiles > 0) {
                    skipped.push(`${scan.unreadableFiles} unreadable ${scan.unreadableFiles === 1 ? 'file' : 'files'}`);
                }
                const detail = skipped.length > 0 ? ` (${skipped.join(', ')} skipped)` : '';
                notes.push(`backlink scan was incomplete${detail}; results may be partial`);
            }
            const baseMessage = `Successfully moved note from ${oldPath} to ${newPath}`;
            const suffix = notes.length > 0
                ? `. ${notes[0].charAt(0).toUpperCase()}${notes[0].slice(1)}${notes.length > 1 ? `; ${notes.slice(1).join('; ')}` : ''}.`
                : '';
            return {
                success: true,
                oldPath,
                newPath,
                message: `${baseMessage}${suffix}`,
                linkedFrom: scan.linkedFrom,
                ...(params.updateLinks === true && { linksUpdated: scan.linksUpdated ?? [] }),
                ...(scan.linkUpdateFailures?.length && { linkUpdateFailures: scan.linkUpdateFailures }),
                ...(scan.ambiguousLinksSkipped.length > 0 && { ambiguousLinksSkipped: scan.ambiguousLinksSkipped }),
                ...(scan.incomplete && { backlinkScanIncomplete: true }),
            };
        }
        catch (error) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Failed to move note: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }
    async findBacklinksForMove(oldRelPath, newRelPath, excludePaths, updateLinks = false) {
        const spec = buildMoveTargetSpec(oldRelPath, newRelPath);
        if (spec.qualifiedTargets.size === 0 && spec.bareUnchanged) {
            return {
                linkedFrom: [],
                ambiguousLinksSkipped: [],
                incomplete: false,
                unreadableDirs: 0,
                unreadableFiles: 0,
                oldFilename: spec.oldFilename,
            };
        }
        const normalizedExcludes = (excludePaths ?? []).map(normalizeSubtree).filter(Boolean);
        const markdownFiles = [];
        let hasDuplicateOldBasename = false;
        let duplicateNew = false;
        const newFilename = newRelPath.slice(newRelPath.lastIndexOf('/') + 1);
        let unreadableDirs = 0;
        let unreadableFiles = 0;
        const scanDirectory = async (dirPath, relativePath, ancestors) => {
            let entries;
            try {
                // Validate literal directory entries, not trimmed user arguments.
                if (this.resolvePath(dirPath) !== dirPath) {
                    unreadableDirs++;
                    return;
                }
                entries = await readdir(dirPath, { withFileTypes: true });
            }
            catch {
                unreadableDirs++;
                return;
            }
            const subDirs = [];
            for (const entry of entries) {
                // Links are only followed when the option is on, and then only to the
                // targets scanNotes accepts.
                if (entry.isSymbolicLink() && !ancestors)
                    continue;
                const entryRelativePath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
                if (isExcludedSubtree(entryRelativePath, normalizedExcludes))
                    continue;
                const fullEntryPath = join(dirPath, entry.name);
                let kind = entry;
                let realPath = fullEntryPath;
                if (ancestors && (entry.isSymbolicLink() || entry.isDirectory())) {
                    if (!this.pathFilter.isAllowedForListing(entryRelativePath))
                        continue;
                    const isNote = this.pathFilter.isAllowedNote(entryRelativePath);
                    try {
                        realPath = realpathSync.native(fullEntryPath);
                        if (entry.isSymbolicLink()) {
                            if (!isAllowedLinkTarget(this.vaultPath, fullEntryPath, realPath, this.pathFilter, isNote))
                                continue;
                            kind = await stat(fullEntryPath);
                        }
                    }
                    catch (error) {
                        // A broken or looping link has nothing to scan. Anything else is
                        // counted, so the caller learns the scan was incomplete.
                        if (['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code ?? ''))
                            continue;
                        if (isNote)
                            unreadableFiles++;
                        else
                            unreadableDirs++;
                        continue;
                    }
                    if (ancestors.has(realPath))
                        continue;
                }
                if (kind.isDirectory()) {
                    if (!this.pathFilter.isAllowedForListing(entryRelativePath))
                        continue;
                    subDirs.push(scanDirectory(fullEntryPath, entryRelativePath, ancestors && new Set([...ancestors, realPath])));
                }
                else if (kind.isFile() && this.pathFilter.isAllowedNote(entryRelativePath)) {
                    if (entryRelativePath !== newRelPath && entry.name.toLowerCase() === newFilename.toLowerCase())
                        duplicateNew = true;
                    if (entry.name.toLowerCase() === spec.oldFilename.toLowerCase() && entryRelativePath !== newRelPath) {
                        hasDuplicateOldBasename = true;
                    }
                    if (isMarkdownFile(entry.name)) {
                        markdownFiles.push(entryRelativePath);
                    }
                }
            }
            if (subDirs.length > 0) {
                await Promise.all(subDirs);
            }
        };
        await scanDirectory(this.vaultPath, '', this.followSymlinks ? new Set([this.vaultPath]) : undefined);
        const linkedFrom = [];
        const ambiguousLinksSkipped = [];
        const BATCH_SIZE = 32;
        for (let i = 0; i < markdownFiles.length; i += BATCH_SIZE) {
            const batch = markdownFiles.slice(i, i + BATCH_SIZE);
            const contents = await Promise.all(batch.map(async (file) => {
                try {
                    // An absolute path preserves a leading space in the first component.
                    const fullPath = join(this.vaultPath, file);
                    if (this.resolvePath(fullPath) === fullPath)
                        return await readFile(fullPath, 'utf-8');
                }
                catch {
                    // A failed scan must not turn a completed move into a failed move.
                }
                unreadableFiles++;
                return null;
            }));
            for (let j = 0; j < batch.length; j++) {
                const content = contents[j];
                if (content === null || content === undefined)
                    continue;
                const { needsRepair, hasAmbiguousBare } = classifyNoteLinks(content, spec, hasDuplicateOldBasename);
                if (needsRepair)
                    linkedFrom.push(batch[j]);
                if (hasAmbiguousBare)
                    ambiguousLinksSkipped.push(batch[j]);
            }
        }
        const linksUpdated = [];
        const linkUpdateFailures = [];
        const remaining = [];
        // A root target cannot be qualified. Don't guess when the scan missed files.
        const canRewrite = updateLinks && !unreadableDirs && !unreadableFiles &&
            !(duplicateNew && !newRelPath.includes('/')) && !/[#|\[\]`\r\n]/.test(newRelPath) &&
            newRelPath.replace(/\.md$/i, '').split('/').every(part => part && part === part.trim());
        for (const file of linkedFrom.sort()) {
            if (canRewrite) {
                try {
                    const path = join(this.vaultPath, file);
                    // Only write direct entries, never an alias into an excluded or external tree.
                    if (this.resolvePath(path, true, false) === path) {
                        await this.withPathLock(path, async (fullPath) => {
                            if (fullPath !== path || this.resolvePath(path, true) !== fullPath)
                                throw new Error('Referrer changed');
                            const content = await readFile(fullPath, 'utf8');
                            if (content.includes('\uFFFD'))
                                throw new Error('Cannot safely round-trip note');
                            const next = rewriteLinks(content, spec, newRelPath, hasDuplicateOldBasename, duplicateNew);
                            if (content !== next) {
                                await this.atomicWrite(fullPath, next, path, true);
                                linksUpdated.push(file);
                            }
                        });
                        continue;
                    }
                }
                catch {
                    linkUpdateFailures.push(file);
                }
            }
            remaining.push(file);
        }
        return {
            ...(updateLinks && { linksUpdated, linkUpdateFailures }),
            linkedFrom: remaining,
            ambiguousLinksSkipped: ambiguousLinksSkipped.sort(),
            incomplete: unreadableDirs > 0 || unreadableFiles > 0,
            unreadableDirs,
            unreadableFiles,
            oldFilename: spec.oldFilename,
        };
    }
    async moveFile(params) {
        const { overwrite = false } = params;
        const oldPath = this.normalizePath(params.oldPath);
        const newPath = this.normalizePath(params.newPath);
        const confirmOldPath = this.normalizePath(params.confirmOldPath);
        const confirmNewPath = this.normalizePath(params.confirmNewPath);
        if (oldPath !== confirmOldPath || newPath !== confirmNewPath) {
            return {
                success: false,
                oldPath,
                newPath,
                message: "Move cancelled: confirmation paths do not match. For safety, oldPath must equal confirmOldPath and newPath must equal confirmNewPath."
            };
        }
        if (!this.pathFilter.isAllowedForListing(oldPath)) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Access denied: ${oldPath}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        if (!this.pathFilter.isAllowedForListing(newPath)) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Access denied: ${newPath}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        // A rename must not turn a non-note (LICENSE, credentials.json) into a
        // readable note, or a written note into a non-note (run.sh).
        if (this.pathFilter.isAllowedNote(oldPath) !== this.pathFilter.isAllowedNote(newPath)) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Access denied: ${oldPath} -> ${newPath}. move_file cannot move a note to a non-note path or a non-note file to a note path.`
            };
        }
        const oldFullPath = this.resolvePath(oldPath, false, true);
        const newFullPath = this.resolvePath(newPath, false, true);
        if (oldFullPath === newFullPath) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Source and target paths are the same: ${oldPath}. Please provide a different target path.`
            };
        }
        try {
            const sourceStat = await stat(oldFullPath);
            if (sourceStat.isDirectory()) {
                return {
                    success: false,
                    oldPath,
                    newPath,
                    message: `Source path is a directory: ${oldPath}. move_file currently supports files only.`
                };
            }
        }
        catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
                return {
                    success: false,
                    oldPath,
                    newPath,
                    message: `Source file not found: ${oldPath}. Use list_directory to see available files.`
                };
            }
            return {
                success: false,
                oldPath,
                newPath,
                message: `Failed to inspect source file: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
        try {
            await mkdir(dirname(newFullPath), { recursive: true });
            if (await this.isExistingDirectory(newFullPath)) {
                return {
                    success: false,
                    oldPath,
                    newPath,
                    message: `Target path is a directory: ${newPath}. Please provide a file path.`
                };
            }
            if (overwrite) {
                try {
                    await rename(oldFullPath, newFullPath);
                }
                catch (error) {
                    if (error instanceof Error && 'code' in error && error.code === 'EXDEV') {
                        await copyFile(oldFullPath, newFullPath);
                        await unlink(oldFullPath);
                    }
                    else {
                        throw error;
                    }
                }
            }
            else {
                // Atomic no-overwrite move: hard link fails with EEXIST if target exists;
                // fall back to COPYFILE_EXCL when hard links aren't supported or cross-device.
                try {
                    await link(oldFullPath, newFullPath);
                    await unlink(oldFullPath);
                }
                catch (error) {
                    const code = error instanceof Error && 'code' in error ? error.code : undefined;
                    if (code === 'EEXIST') {
                        return {
                            success: false,
                            oldPath,
                            newPath,
                            message: `Target file already exists: ${newPath}. Use overwrite=true to replace it.`
                        };
                    }
                    if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP' || code === 'ENOSYS') {
                        try {
                            await copyFile(oldFullPath, newFullPath, constants.COPYFILE_EXCL);
                            await unlink(oldFullPath);
                        }
                        catch (copyErr) {
                            if (copyErr instanceof Error && 'code' in copyErr && copyErr.code === 'EEXIST') {
                                return {
                                    success: false,
                                    oldPath,
                                    newPath,
                                    message: `Target file already exists: ${newPath}. Use overwrite=true to replace it.`
                                };
                            }
                            throw copyErr;
                        }
                    }
                    else {
                        throw error;
                    }
                }
            }
            return {
                success: true,
                oldPath,
                newPath,
                message: `Successfully moved file from ${oldPath} to ${newPath}`
            };
        }
        catch (error) {
            return {
                success: false,
                oldPath,
                newPath,
                message: `Failed to move file: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }
    async readMultipleNotes(params) {
        const { paths, includeContent = true, includeFrontmatter = true } = params;
        if (paths.length > 10) {
            throw new Error('Maximum 10 files per batch read request');
        }
        const results = await Promise.allSettled(paths.map(async (rawPath) => {
            const path = this.normalizePath(rawPath);
            if (!this.pathFilter.isAllowedNote(path)) {
                throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
            }
            const note = await this.readNote(path);
            const result = {
                path,
                obsidianUri: generateObsidianUri(this.vaultPath, path)
            };
            if (includeFrontmatter) {
                result.frontmatter = note.frontmatter;
            }
            if (includeContent) {
                result.content = note.content;
            }
            return result;
        }));
        const successful = [];
        const failed = [];
        results.forEach((result, index) => {
            if (result.status === 'fulfilled') {
                successful.push(result.value);
            }
            else {
                failed.push({
                    path: paths[index] || '',
                    error: result.reason instanceof Error ? result.reason.message : 'Unknown error'
                });
            }
        });
        return { successful, failed };
    }
    async updateFrontmatter(params) {
        const { frontmatter, merge = true } = params;
        const path = this.normalizePath(params.path);
        if (!this.pathFilter.isAllowedNote(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        return this.withPathLock(path, async (fullPath) => {
            const note = await this.readNote(fullPath);
            const newFrontmatter = merge
                ? { ...note.frontmatter, ...frontmatter }
                : frontmatter;
            const validation = this.frontmatterHandler.validate(newFrontmatter);
            if (!validation.isValid) {
                throw new Error(`Invalid frontmatter: ${validation.errors.join(', ')}`);
            }
            const updatedContent = merge && note.matter && note.matter.trim() !== ''
                ? this.frontmatterHandler.preserveStringify(note.matter, frontmatter, note.content)
                : this.frontmatterHandler.stringify(newFrontmatter, note.content);
            await this.atomicWrite(fullPath, updatedContent, path);
        });
    }
    async getNotesInfo(paths) {
        const results = await Promise.allSettled(paths.map(async (rawPath) => {
            const path = this.normalizePath(rawPath);
            if (!this.pathFilter.isAllowedNote(path)) {
                throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
            }
            const fullPath = this.resolvePath(path);
            let handle;
            try {
                handle = await open(fullPath, 'r');
            }
            catch (error) {
                if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
                    throw new Error(`File not found: ${path}`);
                }
                throw error;
            }
            let size;
            let lastModified;
            let firstChunk = '';
            try {
                // Stat and prefix-read on the same file descriptor (no TOCTOU, no full-file load)
                const stats = await handle.stat();
                size = stats.size;
                lastModified = stats.mtime.getTime();
                const buf = Buffer.alloc(16);
                const { bytesRead } = await handle.read(buf, 0, 16, 0);
                firstChunk = buf.subarray(0, bytesRead).toString('utf-8');
            }
            finally {
                await handle.close();
            }
            const hasFrontmatter = /^\ufeff?---\r?\n/.test(firstChunk);
            return {
                path,
                size,
                modified: lastModified,
                hasFrontmatter,
                obsidianUri: generateObsidianUri(this.vaultPath, path)
            };
        }));
        // Keep request order; failed paths become { path, error } entries
        return results.map((result, index) => result.status === 'fulfilled'
            ? result.value
            : {
                path: paths[index] || '',
                error: result.reason instanceof Error ? result.reason.message : 'Unknown error'
            });
    }
    async manageTags(params) {
        const { operation, tags = [] } = params;
        const path = this.normalizePath(params.path);
        if (!VALID_TAG_OPERATIONS.has(operation)) {
            return {
                path,
                operation,
                tags: [],
                success: false,
                message: `Invalid tag operation: ${String(operation)}. Must be 'add', 'remove', or 'list'.`
            };
        }
        if (!this.pathFilter.isAllowedNote(path)) {
            return {
                path,
                operation,
                tags: [],
                success: false,
                message: `Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`
            };
        }
        try {
            if (operation === 'list') {
                const note = await this.readNote(path);
                const fmTags = extractFrontmatterTags(note.frontmatter);
                const allTags = [...new Set([...fmTags, ...extractInlineTags(note.content)])];
                return { path, operation, tags: allTags, success: true };
            }
            return await this.withPathLock(path, async (fullPath) => {
                const note = await this.readNote(fullPath);
                // Mutations only touch frontmatter tags; inline #tags in the body stay untouched (#275).
                let newTags = extractFrontmatterTags(note.frontmatter);
                if (operation === 'add') {
                    for (const tag of tags) {
                        if (!newTags.includes(tag)) {
                            newTags.push(tag);
                        }
                    }
                }
                else if (operation === 'remove') {
                    newTags = newTags.filter(tag => !tags.includes(tag));
                }
                // Build tag updates for preserveStringify
                const tagUpdates = {};
                if (newTags.length > 0) {
                    tagUpdates.tags = newTags;
                }
                else {
                    tagUpdates.tags = undefined;
                }
                // Write back the note with updated frontmatter, preserving raw formatting for unmodified fields
                let updatedContent;
                if (note.matter && note.matter.trim() !== '') {
                    updatedContent = this.frontmatterHandler.preserveStringify(note.matter, tagUpdates, note.content);
                }
                else {
                    const updatedFrontmatter = { ...note.frontmatter };
                    if (newTags.length > 0) {
                        updatedFrontmatter.tags = newTags;
                    }
                    else {
                        delete updatedFrontmatter.tags;
                    }
                    updatedContent = this.frontmatterHandler.stringify(updatedFrontmatter, note.content);
                }
                await this.atomicWrite(fullPath, updatedContent, path);
                return {
                    path,
                    operation,
                    tags: newTags,
                    success: true,
                    message: `Successfully ${operation === 'add' ? 'added' : 'removed'} tags`
                };
            });
        }
        catch (error) {
            return {
                path,
                operation,
                tags: [],
                success: false,
                message: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }
    getVaultPath() {
        return this.vaultPath;
    }
    async readDirectoryEntries(dirPath, relativePath) {
        try {
            return await readdir(dirPath, { withFileTypes: true });
        }
        catch (error) {
            if (relativePath !== '' && isPermissionError(error)) {
                return null;
            }
            throw error;
        }
    }
    /**
     * Resolve an Obsidian wiki link name to its vault-relative paths.
     * Scans the vault for exact filename matches (name + .md).
     *
     * A name containing `/` is path-qualified (Obsidian emits these when a
     * basename is ambiguous, e.g. [[folder/Note]]): it must match the full
     * vault-relative path instead of just the basename.
     *
     * Returns all matches sorted root-first (by path depth ascending), with
     * alphabetical tiebreak at equal depth. Empty array on zero matches.
     * The caller decides how to handle zero/single/multi — this function does
     * not throw on lookup outcomes.
     *
     * Throws only on caller misuse (empty name).
     */
    async findPathForWikiLink(wikiLinkName, excludePaths) {
        if (!wikiLinkName.trim()) {
            throw new Error('Empty wiki link — provide a document name inside [[ ]].');
        }
        const normalizedName = `${wikiLinkName}.md`;
        const isPathQualified = wikiLinkName.includes('/');
        const matches = [];
        await this.scanNotes(excludePaths, (_fullPath, path, name) => {
            if ((isPathQualified ? path : name) === normalizedName)
                matches.push(path);
        });
        // Depth-ascending (root-first), alphabetical tiebreak at equal depth.
        // No current-folder context exists for a standalone MCP tool.
        matches.sort((a, b) => {
            const da = a.split('/').length;
            const db = b.split('/').length;
            return da !== db ? da - db : a.localeCompare(b);
        });
        return matches;
    }
    async getNoteOutline(path) {
        path = this.normalizePath(path);
        if (!this.pathFilter.isAllowedNote(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        const fullPath = this.resolvePath(path);
        const raw = await readFile(fullPath, 'utf-8');
        // A UTF-8 BOM would hide frontmatter or a heading on the first line
        const lines = raw.replace(/^\uFEFF/, '').split('\n');
        const headings = [];
        // Per CommonMark ATX headings: up to 3 leading spaces are allowed before
        // the #s; the heading may have no text at all (bare `#`); and an optional
        // closing sequence of #s (preceded by a space, followed only by trailing
        // spaces) is stripped from the returned text rather than kept literally.
        const headingRegex = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
        // Frontmatter delimiters (---) can themselves look like content but never
        // contain real headings; skip the block so YAML comments (# ...) inside it
        // can't be misdetected as headings. Handles both LF and CRLF line endings,
        // since split('\n') leaves a trailing \r on each line for CRLF files.
        let inFrontmatter = false;
        let frontmatterEnded = false;
        // Fenced code blocks (``` or ~~~) can contain lines that look like
        // headings (e.g. a shell comment or markdown example) but aren't real
        // structure; track fence state and skip everything inside one.
        // Per CommonMark: a fence marker may be indented up to 3 spaces; the
        // opener records both its character and its length, and only a line
        // with the *same* character, at least as many markers, and nothing but
        // trailing whitespace after them closes it (mismatched length, a
        // different character, or trailing content like a language tag on a
        // would-be closer must NOT end the block).
        let inFence = false;
        let fenceChar = '';
        let fenceLength = 0;
        const fenceRegex = /^ {0,3}(`{3,}|~{3,})(.*)$/;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.replace(/\r$/, '');
            if (!frontmatterEnded && i === 0 && trimmed === '---') {
                inFrontmatter = true;
                continue;
            }
            if (inFrontmatter) {
                if (trimmed === '---') {
                    inFrontmatter = false;
                    frontmatterEnded = true;
                }
                continue;
            }
            frontmatterEnded = true;
            const fenceMatch = fenceRegex.exec(trimmed);
            if (fenceMatch) {
                const markers = fenceMatch[1];
                const trailing = fenceMatch[2];
                const char = markers.charAt(0);
                if (!inFence) {
                    inFence = true;
                    fenceChar = char;
                    fenceLength = markers.length;
                }
                else if (char === fenceChar && markers.length >= fenceLength && trailing.trim() === '') {
                    inFence = false;
                    fenceChar = '';
                    fenceLength = 0;
                }
                // Any other fence-like line while inFence (mismatched char, too
                // short, or has trailing content) is just code-block content.
                continue;
            }
            if (inFence) {
                continue;
            }
            const match = headingRegex.exec(trimmed);
            if (match) {
                const rawText = (match[2] ?? '').trim();
                headings.push({ level: match[1].length, text: stripAtxClosingSequence(rawText), line: i + 1 });
            }
        }
        return headings;
    }
    async readNoteLines(params) {
        const path = this.normalizePath(params.path);
        if (!this.pathFilter.isAllowedNote(path)) {
            throw new Error(`Access denied: ${path}. This path is restricted (system files like .obsidian, .git, and dotfiles are not accessible).`);
        }
        const fullPath = this.resolvePath(path);
        const raw = await readFile(fullPath, 'utf-8');
        const lines = raw.split('\n');
        // Both bounds are clamped into [1, lines.length] rather than trusting
        // caller-supplied indices directly - out-of-range start/end (0, negative,
        // or past EOF) previously either threw or silently wrapped via
        // Array.slice's negative-index behavior instead of clamping like end did.
        const clampedStart = Math.min(Math.max(params.startLine, 1), lines.length);
        const clampedEnd = Math.min(Math.max(params.endLine, clampedStart), lines.length);
        return lines.slice(clampedStart - 1, clampedEnd).join('\n');
    }
    async scanNotes(excludePaths, onNote) {
        const normalizedExcludes = (excludePaths ?? []).map(normalizeSubtree).filter(Boolean);
        let totalFolders = 0;
        const scan = async (dir, base, ancestors) => {
            const entries = await this.readDirectoryEntries(dir, base);
            if (!entries)
                return;
            if (base)
                totalFolders++;
            const subDirs = [];
            for (const entry of entries) {
                const path = base ? `${base}/${entry.name}` : entry.name;
                if (isExcludedSubtree(path, normalizedExcludes))
                    continue;
                const fullPath = join(dir, entry.name);
                let kind = entry;
                let realPath = fullPath;
                if (ancestors && (entry.isSymbolicLink() || entry.isDirectory())) {
                    if (!this.pathFilter.isAllowedForListing(path))
                        continue;
                    try {
                        realPath = realpathSync.native(fullPath);
                        if (entry.isSymbolicLink()) {
                            const requireNote = this.pathFilter.isAllowedNote(path);
                            if (!isAllowedLinkTarget(this.vaultPath, fullPath, realPath, this.pathFilter, requireNote))
                                continue;
                            kind = await stat(fullPath);
                        }
                    }
                    catch (error) {
                        if (['ENOENT', 'ELOOP', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code ?? ''))
                            continue;
                        throw error;
                    }
                    if (ancestors.has(realPath))
                        continue;
                }
                if (kind.isDirectory()) {
                    if (!ancestors && !this.pathFilter.isAllowedForListing(path))
                        continue;
                    subDirs.push(scan(fullPath, path, ancestors && new Set([...ancestors, realPath])));
                }
                else if (kind.isFile() && this.pathFilter.isAllowedNote(path)) {
                    onNote(fullPath, path, entry.name);
                }
            }
            if (subDirs.length)
                await Promise.all(subDirs);
        };
        await scan(this.vaultPath, '', this.followSymlinks ? new Set([this.vaultPath]) : undefined);
        return totalFolders;
    }
    async getVaultStats(recentCount = 5, excludePaths) {
        let totalNotes = 0;
        let totalSize = 0;
        const noteFiles = [];
        const totalFolders = await this.scanNotes(excludePaths, (fullPath, relativePath) => {
            noteFiles.push({ fullPath, relativePath });
        });
        const recentFiles = [];
        const BATCH_SIZE = 32;
        for (let i = 0; i < noteFiles.length; i += BATCH_SIZE) {
            const batch = noteFiles.slice(i, i + BATCH_SIZE);
            const statsList = await Promise.all(batch.map(f => stat(f.fullPath).catch((err) => {
                const code = err?.code;
                if (isPermissionError(err) || code === 'ENOENT') {
                    return null;
                }
                throw err;
            })));
            for (let j = 0; j < batch.length; j++) {
                const stats = statsList[j];
                if (!stats)
                    continue;
                totalNotes++;
                totalSize += stats.size;
                const fileInfo = { path: batch[j].relativePath, modified: stats.mtime.getTime() };
                const insertIndex = recentFiles.findIndex(f => f.modified < fileInfo.modified);
                if (insertIndex === -1) {
                    if (recentFiles.length < recentCount)
                        recentFiles.push(fileInfo);
                }
                else {
                    recentFiles.splice(insertIndex, 0, fileInfo);
                    if (recentFiles.length > recentCount)
                        recentFiles.pop();
                }
            }
        }
        return {
            totalNotes,
            totalFolders,
            totalSize,
            recentlyModified: recentFiles
        };
    }
    async listAllTags(options = {}) {
        const tagCounts = new Map();
        const notePaths = [];
        await this.scanNotes(options.excludePaths, fullPath => notePaths.push(fullPath));
        const BATCH_SIZE = 32;
        for (let i = 0; i < notePaths.length; i += BATCH_SIZE) {
            const batch = notePaths.slice(i, i + BATCH_SIZE);
            const contents = await Promise.all(batch.map(p => readFile(p, 'utf-8').catch(() => null)));
            for (const content of contents) {
                if (content === null)
                    continue;
                // Skip YAML parsing when the note has no frontmatter header.
                const hasHeader = content.startsWith('---') || content.startsWith('\ufeff---');
                let body = content;
                if (hasHeader) {
                    const parsed = this.frontmatterHandler.parse(content);
                    for (const tag of extractFrontmatterTags(parsed.frontmatter)) {
                        const normalized = tag.toLowerCase();
                        tagCounts.set(normalized, (tagCounts.get(normalized) || 0) + 1);
                    }
                    body = parsed.content;
                }
                for (const tag of extractInlineTags(body)) {
                    const normalized = tag.toLowerCase();
                    tagCounts.set(normalized, (tagCounts.get(normalized) || 0) + 1);
                }
            }
        }
        const { limit, minCount } = options;
        const tags = Array.from(tagCounts.entries())
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
            .filter((t) => minCount === undefined || t.count >= minCount);
        return limit === undefined ? tags : tags.slice(0, limit);
    }
}
