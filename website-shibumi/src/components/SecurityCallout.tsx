/**
 * "Security" callout on the home page. Lists recent vault-boundary
 * advisories and how to report a new one. Expands and collapses like
 * UpdateCallout: it reuses the `updatesCallout` Alpine module and the
 * shared toggle/panel styles in home.css. The list stays in the DOM when
 * collapsed (clipped, not hidden), so it works without JavaScript.
 * The Markdown counterpart is the "## Security" section in public/index.md.
 */
import { ShieldIcon } from "./icons";

const ADVISORIES_URL = "https://github.com/bitbonsai/mcpvault/security/advisories";

const ADVISORIES = [
  { id: "GHSA-2rq3-fph9-7r5q", fixedIn: "0.18.7", summary: <><code>move_file</code> could rename a non-note file to a note, and on Windows, short and stream names could reach restricted folders.</> },
  { id: "GHSA-mh7j-5mh9-pr4f", fixedIn: "0.18.6", summary: <>A symlink inside the vault could reach <code>.git</code> and <code>.obsidian</code>.</> },
  { id: "GHSA-6p6m-m29v-3gc6", fixedIn: "0.18.6", summary: <>Files without a note extension passed the note allowlist.</> },
  {
    id: "GHSA-rm42-xq32-mp8x",
    fixedIn: "0.18.5",
    summary: (
      <>
        On Windows, a drive-qualified path could write outside the vault (thanks{" "}
        <a href="https://github.com/Szastak" target="_blank" rel="noopener noreferrer">@Szastak</a>
        ).
      </>
    ),
  },
];

export function SecurityCallout() {
  return (
    <section data-component="security-callout" aria-labelledby="security-heading" x-data="updatesCallout">
      <div class="callout-inner">
        <div class="callout-icon">
          <ShieldIcon className="icon" />
        </div>
        <div class="callout-body">
          <div class="updates-heading">
            <h3 id="security-heading">
              Security <span class="version-pill">use v0.18.7+</span>
            </h3>
            <button
              type="button"
              class="updates-toggle updates-toggle-compact"
              aria-expanded="false"
              aria-controls="security-advisories"
              aria-label="Show advisories"
              title="Show advisories"
              x-on:click="toggle()"
              x-bind:aria-expanded="expanded"
              x-bind:class="{ 'is-expanded': expanded }"
              x-bind:aria-label="expanded ? 'Show less' : 'Show advisories'"
              x-bind:title="expanded ? 'Show less' : 'Show advisories'"
            >
              <span class="sr-only" x-text="expanded ? 'Show less' : 'Show advisories'">
                Show advisories
              </span>
              <svg class="updates-chevron" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
              </svg>
            </button>
          </div>

          <p class="latest-update">Use v0.18.7 or later. These advisories are fixed:</p>

          <div id="security-advisories" class="older-updates is-collapsed" x-bind:class="{ 'is-expanded': expanded, 'is-collapsed': !expanded }">
            <ul>
              {ADVISORIES.map((advisory) => (
                <li>
                  <a href={`${ADVISORIES_URL}/${advisory.id}`} target="_blank" rel="noopener noreferrer">
                    {advisory.id}
                  </a>{" "}
                  (fixed in {advisory.fixedIn}): {advisory.summary}
                </li>
              ))}
            </ul>
            <p>
              Found a problem? Report it privately through{" "}
              <a href={`${ADVISORIES_URL}/new`} target="_blank" rel="noopener noreferrer">
                GitHub private vulnerability reporting
              </a>
              . See{" "}
              <a href={ADVISORIES_URL} target="_blank" rel="noopener noreferrer">
                all advisories
              </a>
              .
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
