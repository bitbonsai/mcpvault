import type { PathFilterConfig } from "./types.js";
export declare class PathFilter {
    private static readonly RESTRICTED_SEGMENTS;
    private ignoredPatterns;
    private allowedExtensions;
    constructor(config?: Partial<PathFilterConfig>);
    private simpleGlobMatch;
    /**
     * Canonicalize a path for restricted-directory matching. On Windows the
     * filesystem strips trailing dots and spaces from each path segment, so
     * ".git." and ".git " both resolve to ".git". Fold those away (and collapse
     * "./" / duplicate separators) before matching the deny-list, otherwise the
     * restriction can be bypassed with an equivalent name.
     */
    private canonicalizeForMatch;
    isAllowed(path: string): boolean;
    /**
     * Note tools act on files only, so the last path segment must carry an
     * allowed note extension. isAllowed() lets extensionless names through
     * because they may be folders ("LICENSE", "Makefile" would slip by).
     */
    isAllowedNote(path: string): boolean;
    isAllowedForListing(path: string): boolean;
    isAllowedExternalTarget(targetPath: string, options?: {
        requireNote?: boolean;
        rootPath?: string;
    }): boolean;
    private isIgnoredPath;
    private isFile;
    filterPaths(paths: string[]): string[];
}
//# sourceMappingURL=pathfilter.d.ts.map