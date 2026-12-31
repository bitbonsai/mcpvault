export interface MoveTargetSpec {
    oldFilename: string;
    needle: string;
    bareTargets: Set<string>;
    qualifiedTargets: Set<string>;
    bareUnchanged: boolean;
}
export interface NoteLinkClassification {
    needsRepair: boolean;
    hasAmbiguousBare: boolean;
}
export declare function isMarkdownFile(fileName: string): boolean;
export declare function buildMoveTargetSpec(oldRelPath: string, newRelPath: string): MoveTargetSpec;
/**
 * Extract all Obsidian wiki-link targets (both `[[...]]` and `![[...]]`) from
 * Markdown content, ignoring fenced code blocks, inline code spans, and
 * escaped literals (`\[[...]]`, `\![[...]]`).
 */
export declare function extractWikiLinkTargets(content: string): string[];
export declare function rewriteLinks(content: string, spec: MoveTargetSpec, destination: string, duplicateOld: boolean, duplicateNew: boolean): string;
export declare function classifyNoteLinks(content: string, spec: MoveTargetSpec, hasDuplicateOldBasename: boolean): NoteLinkClassification;
//# sourceMappingURL=backlinks.d.ts.map