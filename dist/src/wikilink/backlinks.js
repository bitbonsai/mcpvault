const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;
export function isMarkdownFile(fileName) {
    return MARKDOWN_EXT_RE.test(fileName);
}
function basenameOf(posixPath) {
    const slash = posixPath.lastIndexOf('/');
    return slash === -1 ? posixPath : posixPath.slice(slash + 1);
}
export function buildMoveTargetSpec(oldRelPath, newRelPath) {
    const oldFilename = basenameOf(oldRelPath);
    const newFilename = basenameOf(newRelPath);
    const oldIsMd = oldRelPath.toLowerCase().endsWith('.md');
    const newIsMd = newRelPath.toLowerCase().endsWith('.md');
    const oldBasename = oldIsMd ? oldFilename.slice(0, -3) : oldFilename;
    const newBasename = newIsMd ? newFilename.slice(0, -3) : newFilename;
    const oldRelNoExt = oldIsMd ? oldRelPath.slice(0, -3) : oldRelPath;
    const newRelNoExt = newIsMd ? newRelPath.slice(0, -3) : newRelPath;
    const bareTargets = new Set([oldFilename]);
    if (oldIsMd) {
        bareTargets.add(oldBasename);
    }
    // Only paths with a folder component are path-qualified; a root note's
    // target ("Plan" / "Plan.md") has no '/' and is always matched as bare so
    // root duplicates are treated as ambiguous bare links.
    const qualifiedTargets = new Set();
    if (oldRelPath.includes('/')) {
        qualifiedTargets.add(oldRelPath);
        if (oldIsMd) {
            qualifiedTargets.add(oldRelNoExt);
        }
    }
    const bareUnchanged = oldIsMd
        ? (newIsMd && oldBasename === newBasename)
        : (!newIsMd && oldFilename === newFilename);
    return {
        oldFilename,
        newFilename,
        newBasename,
        newRelPath,
        newRelNoExt,
        oldIsMd,
        newIsMd,
        newIsRoot: !newRelPath.includes('/'),
        needle: oldBasename,
        bareTargets,
        qualifiedTargets,
        bareUnchanged,
    };
}
function countPrecedingBackslashes(text, index) {
    let count = 0;
    let pos = index - 1;
    while (pos >= 0 && text.charCodeAt(pos) === 92 /* '\\' */) {
        count++;
        pos--;
    }
    return count;
}
function findClosingBackticks(text, start, tickCount) {
    const len = text.length;
    let pos = start;
    while (pos < len) {
        if (text.charCodeAt(pos) === 96 /* '`' */) {
            let run = 1;
            while (pos + run < len && text.charCodeAt(pos + run) === 96) {
                run++;
            }
            if (run === tickCount) {
                return pos;
            }
            pos += run;
        }
        else {
            pos++;
        }
    }
    return -1;
}
function findClosingWikiLink(text, start) {
    const len = text.length;
    let bracketDepth = 0;
    let pos = start;
    while (pos < len) {
        const ch = text.charCodeAt(pos);
        if (ch === 10 /* '\n' */ || ch === 13 /* '\r' */) {
            return -1;
        }
        if (ch === 91 /* '[' */) {
            if (pos + 1 < len && text.charCodeAt(pos + 1) === 91 && countPrecedingBackslashes(text, pos) % 2 === 0) {
                return -1;
            }
            bracketDepth++;
            pos++;
            continue;
        }
        if (ch === 93 /* ']' */) {
            if (pos + 1 < len && text.charCodeAt(pos + 1) === 93) {
                if (countPrecedingBackslashes(text, pos) % 2 === 1) {
                    pos++;
                    continue;
                }
                // Preserve a single closing ']' inside titles/aliases like [[note [b]]] or [[Old|see [1]]].
                if (bracketDepth > 0 && pos + 2 < len && text.charCodeAt(pos + 2) === 93) {
                    bracketDepth--;
                    pos++;
                    continue;
                }
                return pos;
            }
            if (bracketDepth > 0) {
                bracketDepth--;
            }
            pos++;
            continue;
        }
        pos++;
    }
    return -1;
}
function extractTargetSpanFromInner(inner) {
    // Strip alias at first `|` or Markdown table-escaped `\|`.
    let targetEnd = inner.length;
    const pipeIndex = inner.indexOf('|');
    if (pipeIndex !== -1) {
        const bsCount = countPrecedingBackslashes(inner, pipeIndex);
        targetEnd = bsCount === 1 ? pipeIndex - 1 : pipeIndex;
    }
    // Strip heading or block-id fragment (#Heading, #^block-id).
    const hashIndex = inner.slice(0, targetEnd).indexOf('#');
    if (hashIndex !== -1) {
        targetEnd = hashIndex;
    }
    const rawPart = inner.slice(0, targetEnd);
    const trimmed = rawPart.trim();
    if (!trimmed || trimmed.includes('\\')) {
        return null;
    }
    const leadingWs = rawPart.length - rawPart.trimStart().length;
    return { target: trimmed, offset: leadingWs, length: trimmed.length };
}
function scanSegmentsForWikiLinkSpans(segments, spans) {
    if (segments.length === 0)
        return;
    let chunk;
    const chunkStarts = [];
    if (segments.length === 1) {
        chunk = segments[0].text;
        chunkStarts.push(0);
    }
    else {
        const parts = [];
        let offset = 0;
        for (let k = 0; k < segments.length; k++) {
            chunkStarts.push(offset);
            const seg = segments[k];
            parts.push(seg.text);
            offset += seg.text.length + 1; // +1 for joining '\n'
        }
        chunk = parts.join('\n');
    }
    if (!chunk.includes('[['))
        return;
    const len = chunk.length;
    // Only search forward for a closer that exists. A successful search skips
    // the span, so unmatched runs of distinct lengths can't rescan the suffix.
    const lastRun = new Map();
    for (const run of chunk.matchAll(/`+/g))
        lastRun.set(run[0].length, run.index);
    let segIdx = 0;
    const toContentOffset = (chunkIndex) => {
        while (segIdx + 1 < chunkStarts.length && chunkStarts[segIdx + 1] <= chunkIndex) {
            segIdx++;
        }
        return segments[segIdx].contentStart + (chunkIndex - chunkStarts[segIdx]);
    };
    let i = 0;
    while (i < len) {
        const ch = chunk.charCodeAt(i);
        // Inline code span: unescaped run of N backticks closed by an exact run of N backticks.
        if (ch === 96 /* '`' */) {
            if (countPrecedingBackslashes(chunk, i) % 2 === 1) {
                i++;
                continue;
            }
            let tickCount = 1;
            while (i + tickCount < len && chunk.charCodeAt(i + tickCount) === 96) {
                tickCount++;
            }
            const closeIndex = (lastRun.get(tickCount) ?? -1) > i
                ? findClosingBackticks(chunk, i + tickCount, tickCount) : -1;
            if (closeIndex !== -1) {
                i = closeIndex + tickCount;
                continue;
            }
            i += tickCount;
            continue;
        }
        if (ch === 91 /* '[' */ && i + 1 < len && chunk.charCodeAt(i + 1) === 91) {
            const escapedLink = countPrecedingBackslashes(chunk, i) % 2 === 1;
            const escapedEmbed = i > 0 &&
                chunk.charCodeAt(i - 1) === 33 /* '!' */ &&
                countPrecedingBackslashes(chunk, i - 1) % 2 === 1;
            if (escapedLink || escapedEmbed) {
                i += 2;
                continue;
            }
            const close = findClosingWikiLink(chunk, i + 2);
            if (close === -1) {
                i++;
                continue;
            }
            const extracted = extractTargetSpanFromInner(chunk.slice(i + 2, close));
            if (extracted !== null) {
                const start = toContentOffset(i + 2 + extracted.offset);
                spans.push({
                    target: extracted.target,
                    start,
                    end: start + extracted.length,
                });
            }
            i = close + 2;
            continue;
        }
        i++;
    }
}
/**
 * Locate all Obsidian wiki-link target spans (`[[...]]` and `![[...]]`) with
 * exact UTF-16 offsets in the original Markdown content, ignoring fenced code
 * blocks, inline code spans, and escaped literals (`\[[...]]`, `\![[...]]`).
 */
export function scanWikiLinkSpans(content) {
    const spans = [];
    const rawLines = [];
    let pos = 0;
    while (true) {
        const nl = content.indexOf('\n', pos);
        const rawEnd = nl === -1 ? content.length : nl;
        const end = rawEnd > pos && content.charCodeAt(rawEnd - 1) === 13 /* '\r' */ ? rawEnd - 1 : rawEnd;
        rawLines.push({ start: pos, end });
        if (nl === -1)
            break;
        pos = nl + 1;
    }
    let quoteDepth = 0;
    let inFence = false;
    let fenceChar = '';
    let fenceLength = 0;
    let inFrontmatter = false;
    const paragraphSegments = [];
    const flushParagraph = () => {
        if (paragraphSegments.length === 0)
            return;
        scanSegmentsForWikiLinkSpans(paragraphSegments, spans);
        paragraphSegments.length = 0;
    };
    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
        const { start: lineStart, end: lineEnd } = rawLines[lineIndex];
        let contentStart = lineStart;
        let line = content.slice(lineStart, lineEnd);
        if (lineIndex === 0) {
            const firstLine = line.startsWith('\ufeff') ? line.slice(1) : line;
            if (firstLine === '---') {
                for (let k = 1; k < rawLines.length; k++) {
                    const cand = rawLines[k];
                    const candidate = content.slice(cand.start, cand.end);
                    if (candidate === '---' || candidate === '...') {
                        inFrontmatter = true;
                        break;
                    }
                }
                if (inFrontmatter)
                    continue;
            }
        }
        else if (inFrontmatter) {
            if (line === '---' || line === '...') {
                inFrontmatter = false;
                continue;
            }
            // Scan each YAML property line independently so a backtick in one field
            // cannot pair with a backtick in another field and hide a wiki link.
            if (line.includes('[[')) {
                scanSegmentsForWikiLinkSpans([{ contentStart, text: line }], spans);
            }
            continue;
        }
        // Obsidian callouts use blockquotes. A quoted fence ends at the end of
        // its container; markers inside an outer code fence are literal text.
        let depth = 0;
        while (!inFence || depth < quoteDepth) {
            const marker = /^ {0,3}>[ \t]?/.exec(line);
            if (!marker)
                break;
            depth++;
            contentStart += marker[0].length;
            line = line.slice(marker[0].length);
        }
        if (depth !== quoteDepth) {
            flushParagraph();
            inFence = false;
            quoteDepth = depth;
        }
        if (!inFence && paragraphSegments.length === 0 && /^(?: {4}| {0,3}\t)/.test(line))
            continue;
        const fenceMatch = FENCE_RE.exec(line);
        if (fenceMatch) {
            const markers = fenceMatch[1];
            const trailing = fenceMatch[2];
            const char = markers.charAt(0);
            if (!inFence) {
                // CommonMark 4.5: backtick fence info string cannot contain backticks.
                if (char === '~' || !trailing.includes('`')) {
                    flushParagraph();
                    inFence = true;
                    fenceChar = char;
                    fenceLength = markers.length;
                    continue;
                }
            }
            else if (char === fenceChar && markers.length >= fenceLength && trailing.trim() === '') {
                inFence = false;
                fenceChar = '';
                fenceLength = 0;
                continue;
            }
        }
        if (inFence) {
            continue;
        }
        if (line.trim() === '') {
            flushParagraph();
            continue;
        }
        if (HEADING_RE.test(line)) {
            flushParagraph();
            if (line.includes('[[')) {
                scanSegmentsForWikiLinkSpans([{ contentStart, text: line }], spans);
            }
            continue;
        }
        paragraphSegments.push({ contentStart, text: line });
    }
    flushParagraph();
    return spans;
}
/**
 * Extract all Obsidian wiki-link targets (both `[[...]]` and `![[...]]`) from
 * Markdown content, ignoring fenced code blocks, inline code spans, and
 * escaped literals (`\[[...]]`, `\![[...]]`).
 */
export function extractWikiLinkTargets(content) {
    return scanWikiLinkSpans(content).map((span) => span.target);
}
export function classifyNoteLinks(content, spec, hasDuplicateOldBasename) {
    // Fast pre-filter: every matching wiki link contains both `[[` and `spec.needle`.
    if (!content.includes('[[') || !content.includes(spec.needle)) {
        return { needsRepair: false, hasAmbiguousBare: false };
    }
    const targets = extractWikiLinkTargets(content);
    let needsRepair = false;
    let hasAmbiguousBare = false;
    for (const target of targets) {
        if (target.includes('/')) {
            if (spec.qualifiedTargets.has(target)) {
                needsRepair = true;
            }
        }
        else if (!spec.bareUnchanged && spec.bareTargets.has(target)) {
            if (hasDuplicateOldBasename) {
                hasAmbiguousBare = true;
            }
            else {
                needsRepair = true;
            }
        }
        if (needsRepair && hasAmbiguousBare) {
            break;
        }
    }
    return { needsRepair, hasAmbiguousBare };
}
/**
 * Rewrite only unambiguous wiki-link targets referencing a moved note while
 * preserving every byte outside replaced targets (aliases, headings, embeds,
 * escaped table pipes, line endings, whitespace, code blocks, and escapes).
 */
export function rewriteNoteLinks(content, spec, options) {
    if (!content.includes('[[') || !content.includes(spec.needle)) {
        return {
            content,
            changed: false,
            rewrittenCount: 0,
            hasAmbiguousSkipped: false,
            hasUnrepaired: false,
        };
    }
    const { hasDuplicateOldBasename, hasDuplicateNewBasename, scanIncomplete = false } = options;
    const spans = scanWikiLinkSpans(content);
    const edits = [];
    let hasAmbiguousSkipped = false;
    let hasUnrepaired = false;
    for (const span of spans) {
        const { target } = span;
        if (target.includes('/')) {
            if (!spec.qualifiedTargets.has(target)) {
                continue;
            }
            // A root-level destination cannot be path-qualified; if another note
            // shares the destination filename (or an incomplete scan cannot rule
            // one out), leave the link untouched rather than writing an ambiguous
            // bare link.
            if (spec.newIsRoot && (hasDuplicateNewBasename || scanIncomplete)) {
                hasAmbiguousSkipped = true;
                hasUnrepaired = true;
                continue;
            }
            const keepExt = !spec.newIsMd || (spec.oldIsMd && target.toLowerCase().endsWith('.md'));
            const replacement = spec.newIsRoot
                ? (keepExt ? spec.newFilename : spec.newBasename)
                : (keepExt ? spec.newRelPath : spec.newRelNoExt);
            if (replacement !== target) {
                edits.push({ start: span.start, end: span.end, replacement });
            }
        }
        else if (!spec.bareUnchanged && spec.bareTargets.has(target)) {
            if (hasDuplicateOldBasename || scanIncomplete) {
                hasAmbiguousSkipped = true;
                continue;
            }
            if (spec.newIsRoot && hasDuplicateNewBasename) {
                hasAmbiguousSkipped = true;
                hasUnrepaired = true;
                continue;
            }
            const keepExt = !spec.newIsMd || (spec.oldIsMd && target.toLowerCase().endsWith('.md'));
            const mustQualify = hasDuplicateNewBasename && !spec.newIsRoot;
            const replacement = mustQualify
                ? (keepExt ? spec.newRelPath : spec.newRelNoExt)
                : (keepExt ? spec.newFilename : spec.newBasename);
            if (replacement !== target) {
                edits.push({ start: span.start, end: span.end, replacement });
            }
        }
    }
    if (edits.length === 0) {
        return {
            content,
            changed: false,
            rewrittenCount: 0,
            hasAmbiguousSkipped,
            hasUnrepaired,
        };
    }
    const out = [];
    let cursor = 0;
    for (const edit of edits) {
        out.push(content.slice(cursor, edit.start), edit.replacement);
        cursor = edit.end;
    }
    out.push(content.slice(cursor));
    return {
        content: out.join(''),
        changed: true,
        rewrittenCount: edits.length,
        hasAmbiguousSkipped,
        hasUnrepaired,
    };
}
