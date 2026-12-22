import { describe, expect, test } from "vitest";
import { buildMoveTargetSpec, classifyNoteLinks, extractWikiLinkTargets } from "./backlinks.js";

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
