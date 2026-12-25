export interface MoveTargetSpec {
    oldFilename: string;
    newFilename: string;
    newBasename: string;
    newRelPath: string;
    newRelNoExt: string;
    oldIsMd: boolean;
    newIsMd: boolean;
    newIsRoot: boolean;
    needle: string;
    bareTargets: Set<string>;
    qualifiedTargets: Set<string>;
    bareUnchanged: boolean;
}
export interface NoteLinkClassification {
    needsRepair: boolean;
    hasAmbiguousBare: boolean;
}
export interface WikiLinkSpan {
    target: string;
    start: number;
    end: number;
}
export interface RewriteNoteLinksOptions {
    hasDuplicateOldBasename: boolean;
    hasDuplicateNewBasename: boolean;
    scanIncomplete?: boolean;
}
export interface RewriteNoteLinksResult {
    content: string;
    changed: boolean;
    rewrittenCount: number;
    hasAmbiguousSkipped: boolean;
    hasUnrepaired: boolean;
}
export declare function isMarkdownFile(fileName: string): boolean;
export declare function buildMoveTargetSpec(oldRelPath: string, newRelPath: string): MoveTargetSpec;
/**
 * Locate all Obsidian wiki-link target spans (`[[...]]` and `![[...]]`) with
 * exact UTF-16 offsets in the original Markdown content, ignoring fenced code
 * blocks, inline code spans, and escaped literals (`\[[...]]`, `\![[...]]`).
 */
export declare function scanWikiLinkSpans(content: string): WikiLinkSpan[];
/**
 * Extract all Obsidian wiki-link targets (both `[[...]]` and `![[...]]`) from
 * Markdown content, ignoring fenced code blocks, inline code spans, and
 * escaped literals (`\[[...]]`, `\![[...]]`).
 */
export declare function extractWikiLinkTargets(content: string): string[];
export declare function classifyNoteLinks(content: string, spec: MoveTargetSpec, hasDuplicateOldBasename: boolean): NoteLinkClassification;
/**
 * Rewrite only unambiguous wiki-link targets referencing a moved note while
 * preserving every byte outside replaced targets (aliases, headings, embeds,
 * escaped table pipes, line endings, whitespace, code blocks, and escapes).
 */
export declare function rewriteNoteLinks(content: string, spec: MoveTargetSpec, options: RewriteNoteLinksOptions): RewriteNoteLinksResult;
//# sourceMappingURL=backlinks.d.ts.map