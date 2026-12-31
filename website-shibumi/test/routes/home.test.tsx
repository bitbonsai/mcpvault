/**
 * Route assertions for `GET /` (Phase 2, group 2 -- "home").
 *
 * Uses the real `createApp()` factory (not a throwaway Hono instance like
 * shell.test.tsx) so the Markdown-negotiation branch, static-file fallback,
 * and CSS route are all exercised the way a real request would hit them.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../src/app";
import { packageVersion } from "../../src/lib/version";

let publicDir: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  publicDir = await mkdtemp(join(tmpdir(), "shibumi-home-test-"));
  await writeFile(join(publicDir, "index.md"), "# MCPVault\n\nMarkdown counterpart fixture.\n");
  app = createApp({ publicDir, turnstileSiteKey: "test-site-key" });
});

afterAll(async () => {
  await rm(publicDir, { recursive: true, force: true });
});

test("New Year callout is live on New Year’s Eve and expires February 1 UTC", async () => {
  try {
    for (const [date, shown] of [
      ["2026-12-31T22:47:00Z", true], ["2027-01-01T00:00:00Z", true],
      ["2027-01-31T23:59:59Z", true], ["2027-02-01T00:00:00Z", false],
    ] as const) {
      setSystemTime(new Date(date));
      for (const accept of ["text/html", "text/markdown"]) {
        const body = await (await app.request("/", { headers: { accept } })).text();
        expect(body.includes("/newsletter/new-year-2027/")).toBe(shown);
      }
    }
  } finally {
    setSystemTime();
  }
});

describe("GET / (HTML)", () => {
  test("responds 200 text/html", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  test("renders the shared shell around the page", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('data-component="nav"');
    expect(body).toContain('data-component="footer"');
    expect(body).toContain('data-page="home"');
  });

  test("loads the page-specific stylesheet after the shared one", async () => {
    const body = await (await app.request("/")).text();
    const sharedIndex = body.indexOf('href="/styles/shared.css?v=');
    const homeIndex = body.indexOf('href="/styles/home.css?v=');
    expect(sharedIndex).toBeGreaterThan(-1);
    expect(homeIndex).toBeGreaterThan(sharedIndex);
  });

  test("renders Hero with the injected version and the fixed npm downloads link", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain(`v${packageVersion}`);
    expect(body).toContain("AI + Obsidian =");
    expect(body).toContain("Connect MCP clients to your Obsidian vault.");
    // Phase 0 content fix: the downloads badge anchor must point at the
    // scoped package, not the nonexistent unscoped `mcpvault` package.
    const npmDownloadsAnchor = body.indexOf('alt="npm downloads"');
    const precedingMarkup = body.slice(0, npmDownloadsAnchor);
    const anchorStart = precedingMarkup.lastIndexOf("<a ");
    expect(body.slice(anchorStart, npmDownloadsAnchor)).toContain('href="https://www.npmjs.com/package/@bitbonsai/mcpvault"');
  });

  test("renders UpdateCallout and NewsletterSignup without the retired banner", async () => {
    const body = await (await app.request("/")).text();
    expect(body).not.toContain('data-component="spec-preview-callout"');
    expect(body).toContain('data-component="update-callout"');
    expect(body).toContain("Recent updates");
    expect(body).toContain('data-component="newsletter-signup"');
    expect(body).toContain('action="/api/subscribe"');
  });

  test("keeps the latest release callout and Markdown in sync", async () => {
    const body = await (await app.request("/")).text();
    const markdown = await Bun.file(new URL("../../public/index.md", import.meta.url)).text();
    expect(body).toContain(`<span class="version-pill">v${packageVersion}</span>`);
    for (const content of [body, markdown]) {
      expect(content).toContain(`v${packageVersion} (December 2026)`);
      expect(content).toContain("All 18 tools now declare MCP annotations");
      expect(content).toContain("v0.19.0 (December 2026)");
      expect(content).toContain("Over 60% faster vault scans");
      expect(content).toContain("v0.18.9 (December 2026)");
      expect(content).toContain("takes optional");
      expect(content).toContain("v0.18.8 (December 2026)");
      expect(content).toContain("no longer pad untouched lists");
      expect(content).toContain("https://github.com/bayamo");
      expect(content).toContain("v0.18.7 (December 2026)");
      expect(content).toContain("can no longer turn a non-note file into a note");
      expect(content).toContain("v0.18.6 (December 2026)");
      expect(content).toContain("Symlinks inside the vault can no longer reach");
      expect(content).toContain("Note tools now reject files without a note extension");
      expect(content).toContain("v0.18.5 (November 2026)");
      expect(content).toContain("note writes can no longer escape the vault through drive-qualified paths");
      expect(content).toContain("v0.18.4 (November 2026)");
      expect(content).toContain("Absolute note paths now work when the vault is opened through a symlink.");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/284");
      expect(content).toContain("v0.18.3 (November 2026)");
      expect(content).toContain("Note metadata now recognizes frontmatter in CRLF notes.");
      expect(content).toContain("LF behavior and note contents stay unchanged.");
      expect(content).toContain("v0.18.2 (October 2026)");
      expect(content).toContain("CRLF notes keep their tags and line endings.");
      expect(content).toContain("JavaScript frontmatter is treated as note content and never executed");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/163");
      expect(content).toContain("https://github.com/badigit");
      expect(content).toContain("@badigit");
      expect(content).toContain("v0.18.1 (October 2026)");
      expect(content).toContain("Safer note writes preserve in-vault symlinks and POSIX file modes.");
      expect(content).toContain("Updates queue per note within one server instance, and files are replaced atomically");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/263");
      expect(content).toContain("https://github.com/ErycM");
      expect(content).toContain("@ErycM");
      expect(content).toContain("v0.18.0 (October 2026)");
      expect(content).toContain("Requires Node.js 22.12.0 or later.");
      expect(content).toContain("Node 20 users should upgrade Node.js or stay on MCPVault 0.17.3");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/261");
      expect(content).toContain("v0.17.3 (October 2026)");
      expect(content).toContain("Updated system-trash support to");
      expect(content).toContain("Exact-filename safeguards remain enabled");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/253");
    }
  });

  test("credits the move_note contributor in the 0.17.1 HTML and Markdown update", async () => {
    const body = await (await app.request("/")).text();
    const markdown = await Bun.file(new URL("../../public/index.md", import.meta.url)).text();
    for (const content of [body, markdown]) {
      expect(content).toContain("v0.17.1 (October 2026)");
      expect(content).toContain("Hardened vault-boundary checks for symlink paths.");
      expect(content).not.toContain("Unreleased");
      expect(content).toContain("move_note");
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/pull/247");
      expect(content).toContain("https://github.com/mvanhorn");
      expect(content).toContain("@mvanhorn");
    }
  });

  test("newsletter form renders Turnstile with standard form semantics", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('method="post" action="/api/subscribe"');
    expect(body).toContain('name="website"');
    expect(body).toContain('data-sitekey="test-site-key"');
    expect(body).toContain('data-action="newsletter"');
    expect(body).toContain('data-appearance="interaction-only"');
    expect(body).toContain('src="https://challenges.cloudflare.com/turnstile/v0/api.js"');
  });
});

describe("GET / (Alpine interactivity, Phase 3)", () => {
  test("loads the bundled Alpine client script", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('<script type="module" src="/client/alpine.js?v=');
  });

  test("names the nav module and mobile menu wiring", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('x-data="nav"');
    expect(body).toContain('x-on:click="toggle()"');
    expect(body).toContain('x-bind:hidden="!open"');
  });

  test("names the newsletterSignup module and binds the email field/submit handler", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('x-data="newsletterSignup"');
    expect(body).toContain('x-model="email"');
    expect(body).toContain('x-model="website"');
    expect(body).toContain('submit()');
  });

  test("keeps the native form action/method for the newsletter form", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('method="post" action="/api/subscribe"');
  });
});

describe("GET / (Markdown negotiation)", () => {
  test("Accept: text/markdown without text/html serves the Markdown counterpart", async () => {
    const res = await app.request("/", { headers: { accept: "text/markdown" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(await res.text()).toContain("Markdown counterpart fixture.");
  });

  test("a normal browser Accept header still gets the rendered page", async () => {
    const res = await app.request("/", {
      headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    });
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  test("falls back to the HTML page when index.md is missing", async () => {
    const emptyDir = await mkdtemp(join(tmpdir(), "shibumi-home-empty-"));
    const emptyApp = createApp({ publicDir: emptyDir });
    const res = await emptyApp.request("/", { headers: { accept: "text/markdown" } });
    expect(res.headers.get("content-type")).toContain("text/html");
    await rm(emptyDir, { recursive: true, force: true });
  });
});

describe("GET /styles/home.css", () => {
  test("serves the page stylesheet with a CSS content type", async () => {
    const res = await app.request("/styles/home.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    const body = await res.text();
    expect(body).toContain('[data-component="hero"]');
    expect(body).toContain('[data-page="home"]');
  });
});

describe("security callout", () => {
  test("HTML and Markdown list the same advisories and the reporting link", async () => {
    const body = await (await app.request("/")).text();
    const markdown = await Bun.file(join(import.meta.dir, "../../public/index.md")).text();
    expect(body).toContain('data-component="security-callout"');
    // Collapsible like Recent updates, collapsed by default without JS.
    expect(body).toContain('aria-controls="security-advisories"');
    expect(body).toContain('id="security-advisories" class="older-updates is-collapsed"');
    for (const content of [body, markdown]) {
      expect(content).toContain("Use v0.18.7 or later.");
      for (const id of ["GHSA-2rq3-fph9-7r5q", "GHSA-mh7j-5mh9-pr4f", "GHSA-6p6m-m29v-3gc6", "GHSA-rm42-xq32-mp8x"]) {
        expect(content).toContain("https://github.com/bitbonsai/mcpvault/security/advisories/" + id);
      }
      expect(content).toContain("https://github.com/bitbonsai/mcpvault/security/advisories/new");
      expect(content).toContain("https://github.com/Szastak");
      expect(content).toContain("@Szastak");
    }
  });
});
