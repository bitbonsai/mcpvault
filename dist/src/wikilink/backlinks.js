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
function extractTargetFromInner(inner) {
    // Strip alias at first `|` or Markdown table-escaped `\|`.
    let targetPart = inner;
    const pipeIndex = inner.indexOf('|');
    if (pipeIndex !== -1) {
        const bsCount = countPrecedingBackslashes(inner, pipeIndex);
        targetPart = bsCount === 1
            ? inner.slice(0, pipeIndex - 1)
            : inner.slice(0, pipeIndex);
    }
    // Strip heading or block-id fragment (#Heading, #^block-id).
    const hashIndex = targetPart.indexOf('#');
    if (hashIndex !== -1) {
        targetPart = targetPart.slice(0, hashIndex);
    }
    const target = targetPart.trim();
    if (!target || target.includes('\\')) {
        return null;
    }
    return target;
}
function scanChunkForWikiLinks(chunk, targets, offset) {
    const len = chunk.length;
    // Only search forward for a closer that exists. A successful search skips
    // the span, so unmatched runs of distinct lengths can't rescan the suffix.
    const lastRun = new Map();
    for (const run of chunk.matchAll(/`+/g))
        lastRun.set(run[0].length, run.index);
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
            const target = extractTargetFromInner(chunk.slice(i + 2, close));
            if (target !== null) {
                targets.push({ target, start: offset + chunk.indexOf(target, i + 2) });
            }
            i = close + 2;
            continue;
        }
        i++;
    }
}
/**
 * Extract all Obsidian wiki-link targets (both `[[...]]` and `![[...]]`) from
 * Markdown content, ignoring fenced code blocks, inline code spans, and
 * escaped literals (`\[[...]]`, `\![[...]]`).
 */
export function extractWikiLinkTargets(content) {
    return scanLinks(content).map(link => link.target);
}
function scanLinks(content) {
    const targets = [];
    let offset = 0;
    let paragraphStart = 0;
    const lines = content.split('\n');
    let quoteDepth = 0;
    let inFence = false;
    let fenceChar = '';
    let fenceLength = 0;
    let inFrontmatter = false;
    const paragraphLines = [];
    const flushParagraph = () => {
        if (paragraphLines.length === 0)
            return;
        const chunk = paragraphLines.join('\n');
        paragraphLines.length = 0;
        if (chunk.includes('[[')) {
            scanChunkForWikiLinks(chunk, targets, paragraphStart);
        }
    };
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const rawLine = lines[lineIndex];
        const lineStart = offset;
        offset += rawLine.length + 1;
        let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (lineIndex === 0) {
            const firstLine = line.startsWith('\ufeff') ? line.slice(1) : line;
            if (firstLine === '---') {
                for (let k = 1; k < lines.length; k++) {
                    const candidate = lines[k].endsWith('\r') ? lines[k].slice(0, -1) : lines[k];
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
                scanChunkForWikiLinks(rawLine, targets, lineStart);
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
            line = line.slice(marker[0].length);
        }
        if (depth !== quoteDepth) {
            flushParagraph();
            inFence = false;
            quoteDepth = depth;
        }
        if (!inFence && !paragraphLines.length && /^(?: {4}| {0,3}\t)/.test(line))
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
                scanChunkForWikiLinks(rawLine, targets, lineStart);
            }
            continue;
        }
        // Keep quote prefixes and CRs so offsets refer to the unmodified source.
        if (!paragraphLines.length)
            paragraphStart = lineStart;
        paragraphLines.push(rawLine);
    }
    flushParagraph();
    return targets;
}
export function rewriteLinks(content, spec, destination, duplicateOld, duplicateNew) {
    const filename = basenameOf(destination);
    let result = '';
    let cursor = 0;
    for (const { target, start } of scanLinks(content)) {
        const qualified = spec.qualifiedTargets.has(target);
        if (!qualified && (duplicateOld || spec.bareUnchanged || !spec.bareTargets.has(target)))
            continue;
        let replacement = qualified || duplicateNew ? destination : filename;
        if (spec.oldFilename.toLowerCase().endsWith('.md') && basenameOf(target) !== spec.oldFilename) {
            replacement = replacement.replace(/\.md$/i, '');
        }
        result += content.slice(cursor, start) + replacement;
        cursor = start + target.length;
    }
    return result + content.slice(cursor);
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
