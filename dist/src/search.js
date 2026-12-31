import { join, relative, resolve } from 'path';
import { realpathSync } from 'node:fs';
import { isAllowedLinkTarget } from './filesystem.js';
import { readFile, readdir, stat } from 'node:fs/promises';
import { generateObsidianUri } from './uri.js';
/** Normalize a subtree path: forward slashes, no leading/trailing slashes. */
function normalizeSubtree(p) {
    return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}
/** True if a vault-relative path is the subtree itself or sits under it. */
function isUnderSubtree(relativePath, subtree) {
    if (!subtree)
        return false;
    return relativePath === subtree || relativePath.startsWith(subtree + '/');
}
export class SearchService {
    pathFilter;
    canonicalVault;
    vaultPath;
    constructor(vaultPath, pathFilter, options) {
        this.pathFilter = pathFilter;
        this.vaultPath = resolve(vaultPath);
        if (options?.followSymlinks) {
            try {
                this.canonicalVault = realpathSync.native(this.vaultPath);
            }
            catch {
                this.canonicalVault = this.vaultPath;
            }
        }
    }
    async search(params) {
        const { query, limit = 5, searchContent = true, searchFrontmatter = false, caseSensitive = false, pathPrefix, excludePaths } = params;
        if (!query || query.trim().length === 0) {
            throw new Error('Search query cannot be empty');
        }
        const normalizedPrefix = pathPrefix ? normalizeSubtree(pathPrefix) : '';
        const normalizedExcludes = (excludePaths || []).map(normalizeSubtree).filter(Boolean);
        const maxLimit = Math.min(limit, 20);
        // Corpus stats for reranking
        let totalDocLength = 0;
        let docCount = 0;
        const termDocFreq = new Map();
        const candidates = [];
        const searchQuery = caseSensitive ? query : query.toLowerCase();
        const terms = searchQuery.split(/\s+/).filter(t => t.length > 0);
        const scoringTerms = terms.length > 1 ? [...terms, searchQuery] : terms;
        // Recursively find all .md files, pruning restricted/excluded/out-of-prefix dirs
        const markdownFiles = await this.findMarkdownFiles(this.vaultPath, '', normalizedPrefix, normalizedExcludes);
        // Pre-filter by pathFilter before I/O
        const allowedFiles = [];
        for (const fullPath of markdownFiles) {
            // relative() rather than substring(vaultPath.length + 1): a vault at a drive or share root
            // (e.g. "Z:\") already ends in a separator, and the fixed offset cut the first character.
            const relativePath = relative(this.vaultPath, fullPath).replace(/\\/g, '/');
            if (!this.pathFilter.isAllowedNote(relativePath))
                continue;
            // Scope to the requested subtree, and skip excluded subtrees, before I/O
            if (normalizedPrefix && !isUnderSubtree(relativePath, normalizedPrefix))
                continue;
            if (normalizedExcludes.some(ex => isUnderSubtree(relativePath, ex)))
                continue;
            allowedFiles.push({ fullPath, relativePath });
        }
        // Read files in parallel batches
        const BATCH_SIZE = 32;
        for (let start = 0; start < allowedFiles.length; start += BATCH_SIZE) {
            const batch = allowedFiles.slice(start, start + BATCH_SIZE);
            const contents = await Promise.all(batch.map(f => readFile(f.fullPath, 'utf-8').catch(() => null)));
            for (let i = 0; i < batch.length; i++) {
                const raw = contents[i];
                if (raw === null || raw === undefined)
                    continue;
                // A UTF-8 BOM would hide the frontmatter from the matches below
                const content = raw.replace(/^\uFEFF/, '');
                const { relativePath } = batch[i];
                let searchableText = '';
                let lineOffset = 0;
                // Prepare search text based on options (CRLF-aware, preserving physical line numbers)
                if (searchContent && searchFrontmatter) {
                    searchableText = content;
                }
                else if (searchContent) {
                    const frontmatterMatch = content.match(/^---\r?\n(?:([\s\S]*?)\r?\n)?---\r?\n/);
                    if (frontmatterMatch) {
                        searchableText = content.slice(frontmatterMatch[0].length);
                        lineOffset = frontmatterMatch[0].split('\n').length - 1;
                    }
                    else {
                        searchableText = content;
                    }
                }
                else if (searchFrontmatter) {
                    const frontmatterMatch = content.match(/^---\r?\n(?:([\s\S]*?)\r?\n)?---\r?\n/);
                    if (frontmatterMatch) {
                        searchableText = frontmatterMatch[1] || '';
                        lineOffset = 1;
                    }
                    else {
                        searchableText = '';
                    }
                }
                const searchIn = caseSensitive ? searchableText : searchableText.toLowerCase();
                // Collect corpus stats for reranking (count words without allocating an array)
                let docLength = 0;
                let inWord = false;
                for (let k = 0; k < searchIn.length; k++) {
                    const c = searchIn.charCodeAt(k);
                    const isSpace = c === 32 || c === 10 || c === 13 || c === 9;
                    if (!isSpace && !inWord) {
                        docLength++;
                        inWord = true;
                    }
                    else if (isSpace) {
                        inWord = false;
                    }
                }
                totalDocLength += docLength;
                docCount++;
                // Extract title from filename
                const title = relativePath.split('/').pop()?.replace(/\.md$/, '') || relativePath;
                // Check filename match (any term)
                const filenameToSearch = caseSensitive ? title : title.toLowerCase();
                const titleTerms = new Set(scoringTerms.filter(term => filenameToSearch.includes(term)));
                const filenameMatch = titleTerms.size > 0;
                for (const term of scoringTerms) {
                    if (titleTerms.has(term) || searchIn.includes(term)) {
                        termDocFreq.set(term, (termDocFreq.get(term) || 0) + 1);
                    }
                }
                // Check content match (any term)
                const termIndices = terms.map(term => searchIn.indexOf(term));
                const anyTermFound = termIndices.some(idx => idx !== -1);
                const firstIndex = anyTermFound
                    ? Math.min(...termIndices.filter(idx => idx !== -1))
                    : -1;
                if (firstIndex !== -1 || filenameMatch) {
                    let excerpt;
                    let matchCount = 0;
                    let lineNumber = 0;
                    const termFreqs = new Map();
                    if (firstIndex !== -1) {
                        // Find the term that matched first for excerpt
                        const firstTermIdx = termIndices.indexOf(firstIndex);
                        const firstTerm = terms[firstTermIdx];
                        // Extract excerpt around first content match
                        const excerptStart = Math.max(0, firstIndex - 21);
                        const excerptEnd = Math.min(searchableText.length, firstIndex + firstTerm.length + 21);
                        excerpt = searchableText.slice(excerptStart, excerptEnd).trim();
                        // Add ellipsis if excerpt is truncated
                        if (excerptStart > 0)
                            excerpt = '...' + excerpt;
                        if (excerptEnd < searchableText.length)
                            excerpt = excerpt + '...';
                        // Count total content matches across all terms
                        for (const term of scoringTerms) {
                            let count = 0;
                            let searchIndex = 0;
                            while ((searchIndex = searchIn.indexOf(term, searchIndex)) !== -1) {
                                count++;
                                searchIndex += term.length;
                            }
                            termFreqs.set(term, count);
                            matchCount += count;
                        }
                        // Find physical 1-indexed line number of first match
                        const lines = searchableText.slice(0, firstIndex).split('\n');
                        lineNumber = lines.length + lineOffset;
                    }
                    else {
                        // Filename-only match: use beginning of content as excerpt
                        excerpt = searchableText.slice(0, 50).trim();
                        if (searchableText.length > 50)
                            excerpt = excerpt + '...';
                        matchCount = 0;
                        lineNumber = 0;
                    }
                    // Add filename match to count
                    if (filenameMatch)
                        matchCount++;
                    candidates.push({
                        result: {
                            p: relativePath,
                            t: title,
                            ex: excerpt,
                            mc: matchCount,
                            ln: lineNumber,
                            uri: generateObsidianUri(this.vaultPath, relativePath)
                        },
                        termFreqs,
                        titleTerms,
                        docLength
                    });
                }
            }
        }
        const results = this.rerank(candidates, scoringTerms, termDocFreq, docCount, totalDocLength, maxLimit);
        return results;
    }
    async findMarkdownFiles(dirPath, relativePath = '', normalizedPrefix = '', normalizedExcludes = [], ancestors = this.canonicalVault ? new Set([this.canonicalVault]) : undefined) {
        const markdownFiles = [];
        try {
            const entries = await readdir(dirPath, { withFileTypes: true });
            const subDirs = [];
            for (const entry of entries) {
                const entryRelative = relativePath ? `${relativePath}/${entry.name}` : entry.name;
                if (normalizedExcludes.some(ex => isUnderSubtree(entryRelative, ex)))
                    continue;
                const fullPath = join(dirPath, entry.name);
                let kind = entry;
                let realPath = fullPath;
                if (ancestors && this.canonicalVault && (entry.isSymbolicLink() || entry.isDirectory())) {
                    if (!this.pathFilter.isAllowedForListing(entryRelative))
                        continue;
                    try {
                        realPath = realpathSync.native(fullPath);
                        if (entry.isSymbolicLink()) {
                            const candidate = join(this.canonicalVault, entryRelative);
                            const requireNote = this.pathFilter.isAllowedNote(entryRelative);
                            if (!isAllowedLinkTarget(this.canonicalVault, candidate, realPath, this.pathFilter, requireNote))
                                continue;
                            kind = await stat(fullPath);
                        }
                    }
                    catch (error) {
                        if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(error.code ?? ''))
                            continue;
                        throw error;
                    }
                    if (ancestors.has(realPath))
                        continue;
                }
                if (kind.isDirectory()) {
                    if (!this.pathFilter.isAllowedForListing(entryRelative))
                        continue;
                    if (normalizedPrefix &&
                        !isUnderSubtree(entryRelative, normalizedPrefix) &&
                        !normalizedPrefix.startsWith(entryRelative + '/')) {
                        continue;
                    }
                    const branch = ancestors && new Set([...ancestors, realPath]);
                    subDirs.push(this.findMarkdownFiles(fullPath, entryRelative, normalizedPrefix, normalizedExcludes, branch));
                }
                else if (kind.isFile() && entry.name.endsWith('.md')) {
                    markdownFiles.push(fullPath);
                }
            }
            if (subDirs.length > 0) {
                for (const subFiles of await Promise.all(subDirs)) {
                    markdownFiles.push(...subFiles);
                }
            }
        }
        catch (error) {
            if (!relativePath || !['EACCES', 'EPERM'].includes(error.code ?? ''))
                throw error;
        }
        return markdownFiles;
    }
    rerank(candidates, terms, termDocFreq, docCount, totalDocLength, maxLimit) {
        const avgdl = docCount > 0 ? totalDocLength / docCount : 1;
        const k1 = 1.2;
        const b = 0.75;
        const scored = candidates.map(c => {
            let score = 0;
            for (const term of terms) {
                const tf = c.termFreqs.get(term) || 0;
                const df = termDocFreq.get(term) || 0;
                const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
                score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * c.docLength / avgdl));
                // A term in the title counts as much as the body can earn for it, so a
                // note named after the query is not cut off by notes that mention it.
                if (c.titleTerms.has(term))
                    score += idf * (k1 + 1);
            }
            return { score, result: c.result };
        });
        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, maxLimit).map(s => s.result);
    }
}
