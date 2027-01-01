import { test, expect, describe, vi } from "vitest";
import { FrontmatterHandler, parseFrontmatter } from "./frontmatter.js";

const handler = new FrontmatterHandler();

test("parse note with frontmatter", () => {
  const content = `---
title: Test Note
tags: [test, example]
created: 2023-01-01
---

# Test Note

This is a test note with frontmatter.`;

  const result = handler.parse(content);

  expect(result.frontmatter.title).toBe("Test Note");
  expect(result.frontmatter.tags).toEqual(["test", "example"]);
  // YAML 1.2 (yaml package) keeps dates as strings; js-yaml@3 parsed them as Date objects.
  expect(result.frontmatter.created).toBe("2023-01-01");
  expect(result.content.trim()).toBe("# Test Note\n\nThis is a test note with frontmatter.");
});

test("parse note without frontmatter", () => {
  const content = `# Test Note

This is a test note without frontmatter.`;

  const result = handler.parse(content);

  expect(result.frontmatter).toEqual({});
  expect(result.content).toBe(content);
});

describe.each(["\n", "\r\n"])("executable frontmatter with %j line endings", (eol) => {
  test.each(["javascript", "js", "JavaScript", "JS"].flatMap((language) => [
    `---${language}`,
    `\uFEFF---${language}`
  ]))("keeps %j as content without executing it", (opening) => {
    const probe = vi.fn(() => ({ executed: true }));
    vi.stubGlobal("__mcpvaultFrontmatterProbe", probe);
    try {
      const note = [opening, "globalThis.__mcpvaultFrontmatterProbe()", "---", "Body", ""].join(eol);
      const parsed = handler.parse(note);

      expect(probe).not.toHaveBeenCalled();
      expect(parsed.frontmatter).toEqual({});
      expect(parsed.content).toBe(note);
      expect(parsed.originalContent).toBe(note);

      const updated = handler.updateFrontmatter(note, { status: "ok" });
      expect(handler.parse(updated).frontmatter).toEqual({ status: "ok" });
      expect(handler.parse(updated).content).toBe(note);
      expect(probe).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

test("safe JSON frontmatter still parses", () => {
  const note = '---json\n{"tags":["a"]}\n---\nBody';
  expect(handler.parse(note).frontmatter).toEqual({ tags: ["a"] });
  expect(handler.parse(note).content).toBe("Body");
});

test("stringify with frontmatter", () => {
  const frontmatter = {
    title: "Test Note",
    tags: ["test", "example"]
  };
  const content = "# Test Note\n\nContent here.";

  const result = handler.stringify(frontmatter, content);

  expect(result).toContain("---");
  expect(result).toContain("title: Test Note");
  expect(result).toContain("tags:");
  expect(result).toContain("# Test Note");
});

test("stringify without frontmatter", () => {
  const content = "# Test Note\n\nContent here.";

  const result = handler.stringify({}, content);

  expect(result).toBe(content);
});

test("validate valid frontmatter", () => {
  const frontmatter = {
    title: "Valid Title",
    tags: ["tag1", "tag2"],
    date: new Date("2023-01-01"),
    count: 42,
    enabled: true
  };

  const result = handler.validate(frontmatter);

  expect(result.isValid).toBe(true);
  expect(result.errors).toHaveLength(0);
});

test("validate invalid frontmatter with function", () => {
  const frontmatter = {
    title: "Invalid",
    badFunction: () => "not allowed"
  };

  const result = handler.validate(frontmatter);

  expect(result.isValid).toBe(false);
  expect(result.errors.length).toBeGreaterThan(0);
  // The specific error message may vary between YAML libraries
  expect(result.errors[0]).toMatch(/Functions are not allowed|Invalid YAML structure/);
});

test("update frontmatter in existing content", () => {
  const content = `---
title: Old Title
tags: [old]
---

# Content

Some content here.`;

  const updates = {
    title: "New Title",
    modified: "2023-12-01"
  };

  const result = handler.updateFrontmatter(content, updates);

  expect(result).toContain("title: New Title");
  expect(result).toContain("modified: 2023-12-01");
  expect(result).toContain("tags:");
  expect(result).toContain("# Content");
});

test("update frontmatter preserves date format (#77)", () => {
  const content = `---
date: 2026-03-16
---
# Content`;

  const result = handler.updateFrontmatter(content, { title: "New Title" });

  expect(result).toContain("date: 2026-03-16");
  expect(result).not.toContain("T00:00:00.000Z");
});

test("update frontmatter preserves HH:MM time format (#75)", () => {
  const content = `---
time_start: 10:00
time_end: 14:30
---
# Content`;

  const result = handler.updateFrontmatter(content, { animal: "dolphin" });

  expect(result).toContain("time_start: 10:00");
  expect(result).toContain("time_end: 14:30");
  expect(result).not.toContain("time_start: 600");
  expect(result).not.toContain("time_end: 870");
});

test("update frontmatter preserves quote styles (#76)", () => {
  const content = `---
categories:
  - "[[Meetings]]"
people:
  - "[[Bob]]"
---
# Content`;

  const result = handler.updateFrontmatter(content, { status: "done" });

  expect(result).toContain('"[[Meetings]]"');
  expect(result).toContain('"[[Bob]]"');
});

test("update frontmatter does not re-quote unmodified plain dates or change quote style (#116)", () => {
  const content = `---
created: 2026-04-23
tags:
  - type/meeting
project: abc
attendees:
  - "[[John-Brown]]"
summary: Some summary text
---
Body text here.`;

  const result = handler.updateFrontmatter(content, { status: "active" });

  // Plain date stays plain, not single-quoted
  expect(result).toContain("created: 2026-04-23");
  expect(result).not.toContain("created: '2026-04-23'");
  // Double-quoted wikilink keeps double quotes, not converted to single
  expect(result).toContain('"[[John-Brown]]"');
  expect(result).not.toContain("'[[John-Brown]]'");
  // The new field is added
  expect(result).toContain("status: active");
});

describe("parseFrontmatter", () => {
  test("returns undefined for null and undefined", () => {
    expect(parseFrontmatter(null)).toBeUndefined();
    expect(parseFrontmatter(undefined)).toBeUndefined();
  });

  test("passes through a plain object", () => {
    const obj = { tags: ["test"], title: "Hello" };
    expect(parseFrontmatter(obj)).toBe(obj);
  });

  test("parses a JSON string into an object", () => {
    const input = '{"tags": ["test"], "title": "Hello"}';
    expect(parseFrontmatter(input)).toEqual({ tags: ["test"], title: "Hello" });
  });

  test("parses an empty JSON object string", () => {
    expect(parseFrontmatter("{}")).toEqual({});
  });

  test("throws for a non-JSON string", () => {
    expect(() => parseFrontmatter("not json")).toThrow("frontmatter must be a JSON object");
  });

  test("throws for a JSON array string", () => {
    expect(() => parseFrontmatter('[1, 2, 3]')).toThrow("frontmatter must be a JSON object");
  });

  test("throws for a JSON primitive string", () => {
    expect(() => parseFrontmatter('"just a string"')).toThrow("frontmatter must be a JSON object");
  });

  test("throws for an array value", () => {
    expect(() => parseFrontmatter([1, 2, 3])).toThrow("frontmatter must be a JSON object");
  });

  test("throws for a number value", () => {
    expect(() => parseFrontmatter(42)).toThrow("frontmatter must be a JSON object");
  });
});

const crlfNote = [
  "---",
  "title: Test",
  "tags:",
  "  - a",
  "---",
  "",
  "# Head",
  "body line",
  "",
].join("\r\n");

describe("CRLF notes", () => {
  test.each(["tags: [a]", "tags:\r\n  - a", 'tags: ["a"]'])(
    "parses %s before updating without changing raw content",
    (yaml) => {
      const body = "\r\n# Head\r\nbody line";
      const note = `---\r\n${yaml}\r\n---\r\n${body}`;
      const parsed = handler.parse(note);

      expect(parsed.frontmatter.tags).toEqual(["a"]);
      expect(parsed.content).toBe(body);
      expect(parsed.originalContent).toBe(note);
      expect(parsed.matter).toBe(`\r\n${yaml}\r`);

      const out = handler.updateFrontmatter(note, { status: "ok" });
      expect(handler.parse(out).frontmatter).toEqual({ tags: ["a"], status: "ok" });
      expect(handler.parse(out).content).toBe(body);
      expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    }
  );

  test.each(["", "---\r\n---\r\n"])(
    "adds frontmatter to CRLF notes with empty or missing frontmatter (%j)",
    (prefix) => {
      const body = "# Head\r\nbody line\r\n";
      const out = handler.updateFrontmatter(prefix + body, { status: "ok" });

      expect(handler.parse(out).frontmatter).toEqual({ status: "ok" });
      expect(handler.parse(out).content).toBe(body);
      expect(out.startsWith("---\r\n")).toBe(true);
      expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    }
  );

  test("stringify uses CRLF without rewriting body characters", () => {
    const body = "# Head\r\nbody\rwith carriage return\r\n";
    const out = handler.stringify({ tags: ["a"] }, body);

    expect(out).toBe(`---\r\ntags:\r\n  - a\r\n---\r\n${body}`);
  });

  test("parse does not leak \r into frontmatter values", () => {
    const parsed = handler.parse(crlfNote);

    expect(parsed.frontmatter.title).toBe("Test");
    expect(parsed.frontmatter.tags).toEqual(["a"]);
  });

  test("updateFrontmatter keeps tags intact and does not quote them", () => {
    const out = handler.updateFrontmatter(crlfNote, { status: "ok" });

    expect(out).not.toContain('"a\r"');
    expect(out).not.toContain("a\r\r");
    expect(handler.parse(out).frontmatter.tags).toEqual(["a"]);
    expect(handler.parse(out).frontmatter.status).toBe("ok");
  });

  test("updateFrontmatter preserves CRLF throughout the file", () => {
    const out = handler.updateFrontmatter(crlfNote, { status: "ok" });

    // every \n must be part of a \r\n pair — no mixed endings
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    expect(out.startsWith("---\r\n")).toBe(true);
  });

  test("appending to a CRLF note does not corrupt frontmatter", () => {
    const parsed = handler.parse(crlfNote);
    const out = handler.preserveStringify(parsed.matter!, {}, parsed.content + "appended\r\n");

    expect(handler.parse(out).frontmatter.tags).toEqual(["a"]);
    expect(out).toContain("appended");
  });

  test("LF notes stay LF (no regression)", () => {
    const lfNote = crlfNote.replace(/\r\n/g, "\n");
    const out = handler.updateFrontmatter(lfNote, { status: "ok" });

    expect(out).not.toContain("\r");
    expect(handler.parse(out).frontmatter.tags).toEqual(["a"]);
  });
});

describe("flow-style lists stay unpadded (#288)", () => {
  test.each(["\n", "\r\n"])("appending and prepending keep frontmatter byte-identical (%j)", (eol) => {
    const fm = `---${eol}tags: [mcpvault-eval, fixture]${eol}---${eol}`;
    const parsed = handler.parse(`${fm}Body${eol}`);
    expect(handler.preserveStringify(parsed.matter!, {}, parsed.content + "more")).toBe(`${fm}Body${eol}more`);
    expect(handler.preserveStringify(parsed.matter!, {}, "more" + parsed.content)).toBe(`${fm}moreBody${eol}`);
  });

  test("updateFrontmatter leaves an untouched flow list byte-identical", () => {
    const out = handler.updateFrontmatter("---\ntags: [mcpvault-eval, fixture]\n---\nBody\n", { status: "x" });
    expect(out).toBe("---\ntags: [mcpvault-eval, fixture]\nstatus: x\n---\nBody\n");
  });
});

describe("values longer than 80 characters stay on one line", () => {
  const description = "A summary typed into the Obsidian properties panel that runs well past the eighty character mark.";
  const longFields = [
    `description: ${description}`,
    `quoted: "${description}"`,
    "aliases: [first alias, second alias, third alias, fourth alias, fifth alias, sixth alias]",
  ].join("\n");

  test.each(["\n", "\r\n"])("updateFrontmatter leaves untouched long values byte-identical (%j)", (eol) => {
    const note = `---\n${longFields}\n---\nBody\n`.replace(/\n/g, eol);
    const expected = `---\n${longFields}\nstatus: x\n---\nBody\n`.replace(/\n/g, eol);
    expect(handler.updateFrontmatter(note, { status: "x" })).toBe(expected);
  });

  test("new frontmatter is written without folding", () => {
    expect(handler.stringify({ description }, "Body\n")).toBe(`---\ndescription: ${description}\n---\nBody\n`);
  });
});

describe("untouched numbers keep their spelling", () => {
  const numbers = [
    "phone: 0541234567",
    "zip: 02134 # Boston",
    "discord: 1234567890123456789",
    "order: 20261231000000000017",
    "ratio: 0.1000000000000000055",
    "version: 1.10",
    "offset: +5",
    "hex: 0x1F",
    "exp: 1E3",
    "limit: .INF",
    "codes: [007, 1E3]",
    "nested:",
    "  - 00042",
    "007: numeric key",
  ].join("\n");

  test.each(["\n", "\r\n"])("updateFrontmatter leaves them byte-identical (%j)", (eol) => {
    const note = `---\n${numbers}\n---\nBody\n`.replace(/\n/g, eol);
    const expected = `---\n${numbers}\nstatus: x\n---\nBody\n`.replace(/\n/g, eol);
    expect(handler.updateFrontmatter(note, { status: "x" })).toBe(expected);
  });

  test("changed and new numbers are written with their new value", () => {
    const note = "---\nzip: 02134\nratio: 0.1000000000000000055\ntitle: ... draft\nkeep: 007\n---\nBody\n";
    const out = handler.updateFrontmatter(note, { zip: 90210, ratio: 0.5, title: 7, count: 3 });
    expect(out).toBe("---\nzip: 90210\nratio: 0.5\ntitle: 7\nkeep: 007\ncount: 3\n---\nBody\n");
  });
});
