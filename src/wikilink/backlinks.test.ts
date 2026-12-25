import { describe, expect, test } from "vitest";
import { buildMoveTargetSpec, classifyNoteLinks, extractWikiLinkTargets, rewriteNoteLinks } from "./backlinks.js";

describe("extractWikiLinkTargets", () => {
  test("extracts exact targets, aliases, escaped table pipes, headings, block ids, embeds, and qualified paths", () => {
    const md = [
      "Plain [[Old]] and explicit [[Old.md]].",
      "Alias [[Old|the old note]] and table | [[Old\\|table alias]] |.",
      "Heading [[Old#Section]] and block [[Old#^abc123]].",
      "Combined [[Old#Section|see it]] and | [[Old#Section\\|table sec]] |.",
      "Embed ![[Old]] and ![[notes/Old.md#Part\\|embed alias]].",
      "Qualified [[notes/Old]] and [[notes/Old.md]].",
      "Brackets [[note [b]]] and alias brackets [[Old|see [1]]].",
      "Unclosed [[ignored then [[Old]].",
      "Same-note heading [[#OnlyHeading]] and malformed [[Old\\\\|bad]].",
    ].join("\n");

    expect(extractWikiLinkTargets(md)).toEqual([
      "Old",
      "Old.md",
      "Old",
      "Old",
      "Old",
      "Old",
      "Old",
      "Old",
      "Old",
      "notes/Old.md",
      "notes/Old",
      "notes/Old.md",
      "note [b]",
      "Old",
      "Old",
    ]);
  });

  test("ignores escaped literals while keeping links after escaped backslashes", () => {
    const md = [
      "Escaped link \\[[Old]] and \\[[Old|a]] and \\[\\[Old]].",
      "Escaped embed \\![[Old]] and ![\\[Old]] and \\\\\\[[Old]].",
      "Escaped close [[Old\\]] and [[Old|alias\\]].",
      "Real after escaped backslash: \\\\[[RealLink]] and \\\\![[RealEmbed]].",
      "Real with escaped backslash before close: [[RealClose|alias\\\\]].",
    ].join("\n");

    expect(extractWikiLinkTargets(md)).toEqual(["RealLink", "RealEmbed", "RealClose"]);
  });

  test("ignores fenced code blocks (backtick and tilde, up to 3 spaces, matching length)", () => {
    const md = [
      "Before [[A]].",
      "```markdown",
      "[[Ignored1]]",
      "~~~",
      "```md",
      "[[Ignored2]]",
      "```",
      "Between [[B]].",
      "   ~~~~",
      "~~~",
      "[[Ignored3]]",
      "   ~~~~",
      "````",
      "```",
      "[[Ignored4]]",
      "````",
      "```[[InlineTriple]]```",
      "After [[C]].",
    ].join("\n");

    expect(extractWikiLinkTargets(md)).toEqual(["A", "B", "C"]);
  });

  test("ignores inline code spans and handles unclosed or escaped backticks cleanly", () => {
    const md = [
      "Single `[[Ignored1]]` and double ``[[Ignored2]]`` and nested `` `[[Ignored3]]` ``.",
      "Inline `multi",
      "line [[Ignored4]]` span.",
      "",
      "Stray ` backtick then [[Found1]].",
      "",
      "Escaped \\`[[Found2]]\\` backticks.",
      "Stray ` before heading",
      "# Heading with [[Found3]]",
      "Closing ` backtick after heading.",
    ].join("\n");

    expect(extractWikiLinkTargets(md)).toEqual(["Found1", "Found2", "Found3"]);
  });

  test("ignores quoted fences and indented blocks without hiding adjacent links", () => {
    const md = [
      "> [!note] [[Before]]", "> ~~~", "> [[Hidden]]", "> ~~~", "> [[After]]",
      "", "    [[Indented]]", "\t[[Tab]]", "", "[[Visible]]",
      "> > ```", "> > [[Hidden]]", "[[Outside]]",
    ].join("\n");
    expect(extractWikiLinkTargets(md)).toEqual(["Before", "After", "Visible", "Outside"]);
  });

  test("handles many distinct unmatched backtick runs in one paragraph", () => {
    const runs = Array.from({ length: 2000 }, (_, i) => "`".repeat(i + 1)).join(" ");
    expect(extractWikiLinkTargets(`[[Before]] ${runs} [[After]]`)).toEqual(["Before", "After"]);
  });

  test("extracts frontmatter wiki links without letting stray YAML backticks swallow other fields", () => {
    const md = [
      "---",
      'note: "stray ` tick"',
      'related: "[[FmTarget]]"',
      'other: "closing ` tick"',
      "---",
      "Body [[BodyTarget]].",
    ].join("\n");

    expect(extractWikiLinkTargets(md)).toEqual(["FmTarget", "BodyTarget"]);
  });
});

describe("classifyNoteLinks", () => {
  test("treats root note targets as bare so root duplicates are flagged as ambiguous", () => {
    const spec = buildMoveTargetSpec("Plan.md", "Roadmap.md");
    expect(spec.qualifiedTargets.size).toBe(0);

    expect(classifyNoteLinks("See [[Plan]]", spec, true)).toEqual({
      needsRepair: false,
      hasAmbiguousBare: true,
    });
    expect(classifyNoteLinks("See [[Plan.md]]", spec, true)).toEqual({
      needsRepair: false,
      hasAmbiguousBare: true,
    });
    expect(classifyNoteLinks("See [[Plan]]", spec, false)).toEqual({
      needsRepair: true,
      hasAmbiguousBare: false,
    });
  });

  test("skips unchanged bare links on same-name folder moves while flagging qualified links", () => {
    const spec = buildMoveTargetSpec("inbox/Idea.md", "done/Idea.md");
    expect(spec.bareUnchanged).toBe(true);

    expect(classifyNoteLinks("Bare [[Idea]] and [[Idea.md]]", spec, false)).toEqual({
      needsRepair: false,
      hasAmbiguousBare: false,
    });
    expect(classifyNoteLinks("Qualified [[inbox/Idea]]", spec, false)).toEqual({
      needsRepair: true,
      hasAmbiguousBare: false,
    });
  });

  test("treats .md -> .txt rename as breaking bare links", () => {
    const spec = buildMoveTargetSpec("notes/Idea.md", "notes/Idea.txt");
    expect(spec.bareUnchanged).toBe(false);

    expect(classifyNoteLinks("See [[Idea]]", spec, false)).toEqual({
      needsRepair: true,
      hasAmbiguousBare: false,
    });
  });
});

describe("rewriteNoteLinks (#325)", () => {
  test("mixed CRLF fixture: rewrites unambiguous qualified embed with escaped pipe, preserves ambiguous bare link, escapes, code, and unrelated bytes", () => {
    const spec = buildMoveTargetSpec("a/Wisp.md", "c/Halo.md");
    const original = [
      "| Col | Ref |",
      "| --- | --- |",
      "| live | ![[a/Wisp#Sky\\|glow]] |",
      "| bare | [[Wisp|fog]] |",
      "| esc  | \\![[a/Wisp#Sky\\|glow]] and \\[[a/Wisp]] |",
      "| code | `![[a/Wisp#Sky\\|glow]]` |",
      "```md",
      "![[a/Wisp#Sky\\|glow]]",
      "```",
      "trailing spaces   ",
      "",
    ].join("\r\n");

    // Duplicate source (b/Wisp.md) and duplicate destination (b/Halo.md).
    const withBothDups = rewriteNoteLinks(original, spec, {
      hasDuplicateOldBasename: true,
      hasDuplicateNewBasename: true,
    });
    expect(withBothDups.changed).toBe(true);
    expect(withBothDups.rewrittenCount).toBe(1);
    expect(withBothDups.hasAmbiguousSkipped).toBe(true);
    expect(withBothDups.hasUnrepaired).toBe(false);
    expect(withBothDups.content).toBe(
      original.replace("| live | ![[a/Wisp#Sky\\|glow]] |", "| live | ![[c/Halo#Sky\\|glow]] |")
    );

    // Without b/Wisp.md, bare alias is unambiguous and qualifies due to b/Halo.md collision.
    const withoutOldDup = rewriteNoteLinks(original, spec, {
      hasDuplicateOldBasename: false,
      hasDuplicateNewBasename: true,
    });
    expect(withoutOldDup.changed).toBe(true);
    expect(withoutOldDup.rewrittenCount).toBe(2);
    expect(withoutOldDup.hasAmbiguousSkipped).toBe(false);
    expect(withoutOldDup.hasUnrepaired).toBe(false);
    expect(withoutOldDup.content).toBe(
      original
        .replace("| live | ![[a/Wisp#Sky\\|glow]] |", "| live | ![[c/Halo#Sky\\|glow]] |")
        .replace("| bare | [[Wisp|fog]] |", "| bare | [[c/Halo|fog]] |")
    );
  });

  test("preserves extensions, headings, block ids, aliases, whitespace inside brackets, BOM, frontmatter, and blockquotes", () => {
    const spec = buildMoveTargetSpec("notes/Old.md", "archive/New.md");
    const original = [
      "\ufeff---",
      'related: "[[Old]]"',
      "---",
      "> [!note] [[ notes/Old.md#Part | see [1] ]]",
      "Block [[Old#^blk1]] and explicit [[Old.md#H1]].",
    ].join("\r\n");

    const res = rewriteNoteLinks(original, spec, {
      hasDuplicateOldBasename: false,
      hasDuplicateNewBasename: false,
    });
    expect(res.changed).toBe(true);
    expect(res.rewrittenCount).toBe(4);
    expect(res.content).toBe([
      "\ufeff---",
      'related: "[[New]]"',
      "---",
      "> [!note] [[ archive/New.md#Part | see [1] ]]",
      "Block [[New#^blk1]] and explicit [[New.md#H1]].",
    ].join("\r\n"));
  });

  test("handles root-level moves, root destination collisions, partial scans, same-name folder moves, and extension changes", () => {
    // Unique root destination rewrites cleanly.
    const toRoot = buildMoveTargetSpec("a/Old.md", "Halo.md");
    expect(
      rewriteNoteLinks("See [[a/Old]] and [[Old|x]]", toRoot, {
        hasDuplicateOldBasename: false,
        hasDuplicateNewBasename: false,
      })
    ).toEqual({
      content: "See [[Halo]] and [[Halo|x]]",
      changed: true,
      rewrittenCount: 2,
      hasAmbiguousSkipped: false,
      hasUnrepaired: false,
    });

    // Colliding root destination (e.g. b/Halo.md exists) cannot be path-qualified: skip safely.
    expect(
      rewriteNoteLinks("See [[a/Old]] and [[Old|x]]", toRoot, {
        hasDuplicateOldBasename: false,
        hasDuplicateNewBasename: true,
      })
    ).toEqual({
      content: "See [[a/Old]] and [[Old|x]]",
      changed: false,
      rewrittenCount: 0,
      hasAmbiguousSkipped: true,
      hasUnrepaired: true,
    });

    // Partial scan skips bare links but still rewrites path-qualified links to folder destinations.
    const folderMove = buildMoveTargetSpec("a/Old.md", "c/New.md");
    expect(
      rewriteNoteLinks("Bare [[Old]] and qual [[a/Old]]", folderMove, {
        hasDuplicateOldBasename: false,
        hasDuplicateNewBasename: false,
        scanIncomplete: true,
      })
    ).toEqual({
      content: "Bare [[Old]] and qual [[c/New]]",
      changed: true,
      rewrittenCount: 1,
      hasAmbiguousSkipped: true,
      hasUnrepaired: false,
    });

    // Same-name folder move skips bare links without touching content.
    const sameName = buildMoveTargetSpec("inbox/Idea.md", "done/Idea.md");
    expect(
      rewriteNoteLinks("Bare [[Idea]] only", sameName, {
        hasDuplicateOldBasename: false,
        hasDuplicateNewBasename: false,
      })
    ).toEqual({
      content: "Bare [[Idea]] only",
      changed: false,
      rewrittenCount: 0,
      hasAmbiguousSkipped: false,
      hasUnrepaired: false,
    });

    // .md -> .txt rename preserves .txt extension in rewritten target.
    const extChange = buildMoveTargetSpec("notes/Idea.md", "notes/Idea.txt");
    expect(
      rewriteNoteLinks("See [[Idea]] and [[notes/Idea]]", extChange, {
        hasDuplicateOldBasename: false,
        hasDuplicateNewBasename: false,
      })
    ).toEqual({
      content: "See [[Idea.txt]] and [[notes/Idea.txt]]",
      changed: true,
      rewrittenCount: 2,
      hasAmbiguousSkipped: false,
      hasUnrepaired: false,
    });
  });
});
