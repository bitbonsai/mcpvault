import { relative, isAbsolute } from 'path';
import { FrontmatterHandler } from './frontmatter.js';
import { PathFilter } from './pathfilter.js';
import type { ParsedNote, DirectoryListing, NoteWriteParams, DeleteNoteParams, DeleteResult, MoveNoteParams, MoveFileParams, MoveResult, BatchReadParams, BatchReadResult, UpdateFrontmatterParams, NoteInfo, NoteInfoError, TagManagementParams, TagManagementResult, PatchNoteParams, PatchNoteResult, VaultStats, NoteHeading, ReadNoteLinesParams } from './types.js';
/**
 * True when `target` is `vault` or sits inside it. A cross-drive target on
 * Windows makes `relative()` return an absolute path ("D:\\x"), which a plain
 * `startsWith('..')` check misses. `pathImpl` lets tests pass `path.win32`.
 */
export declare function isInsideVault(vault: string, target: string, pathImpl?: {
    relative: typeof relative;
    isAbsolute: typeof isAbsolute;
    sep: string;
}): boolean;
/**
 * Map a filesystem write failure to a clear, accurate Error.
 *
 * Classifies by the Node error `code`, NOT by message substring. The old
 * substring matching (`message.includes('space')`) mislabeled any error whose
 * message merely contained "space" as a disk-full error, producing false
 * "No space left on device" reports (#109). Errors we threw ourselves with a
 * meaningful message (no `code`) pass through unchanged.
 */
export declare function classifyWriteError(error: unknown, path: string): Error;
export declare function normalizeSubtree(path: string): string;
export declare function isAllowedLinkTarget(vault: string, candidate: string, target: string, filter: PathFilter, requireNote: boolean): boolean;
export interface FileSystemServiceOptions {
    followSymlinks?: boolean;
}
export declare class FileSystemService {
    private vaultPath;
    private readonly followSymlinks;
    private frontmatterHandler;
    private pathFilter;
    private writeChains;
    private lexicalVaultPath;
    constructor(vaultPath: string, pathFilter?: PathFilter, frontmatterHandler?: FrontmatterHandler, options?: FileSystemServiceOptions);
    /**
     * Normalize an incoming path to be vault-relative. Strips the vault path
     * prefix when a caller passes an absolute path inside the vault
     * (e.g. "/Users/me/vault/wiki/note.md" -> "wiki/note.md"). Bare "/" maps to
     * the vault root; other absolute paths stay absolute so resolvePath()
     * rejects them as outside the vault (#311).
     */
    normalizePath(inputPath: string): string;
    private resolvePath;
    private withPathLock;
    private atomicWrite;
    private isExistingDirectory;
    readNote(path: string): Promise<ParsedNote>;
    writeNote(params: NoteWriteParams): Promise<void>;
    patchNote(params: PatchNoteParams): Promise<PatchNoteResult>;
    listDirectory(path?: string): Promise<DirectoryListing>;
    exists(path: string): Promise<boolean>;
    isDirectory(path: string): Promise<boolean>;
    deleteNote(params: DeleteNoteParams): Promise<DeleteResult>;
    moveNote(params: MoveNoteParams, excludePaths?: string[]): Promise<MoveResult>;
    private findBacklinksForMove;
    moveFile(params: MoveFileParams): Promise<MoveResult>;
    readMultipleNotes(params: BatchReadParams): Promise<BatchReadResult>;
    updateFrontmatter(params: UpdateFrontmatterParams): Promise<void>;
    getNotesInfo(paths: string[]): Promise<Array<NoteInfo | NoteInfoError>>;
    manageTags(params: TagManagementParams): Promise<TagManagementResult>;
    getVaultPath(): string;
    private readDirectoryEntries;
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
    findPathForWikiLink(wikiLinkName: string, excludePaths?: string[]): Promise<string[]>;
    getNoteOutline(path: string): Promise<NoteHeading[]>;
    readNoteLines(params: ReadNoteLinesParams): Promise<string>;
    private scanNotes;
    getVaultStats(recentCount?: number, excludePaths?: string[]): Promise<VaultStats>;
    listAllTags(options?: {
        limit?: number | undefined;
        minCount?: number | undefined;
        excludePaths?: string[] | undefined;
    }): Promise<Array<{
        tag: string;
        count: number;
    }>>;
}
//# sourceMappingURL=filesystem.d.ts.map