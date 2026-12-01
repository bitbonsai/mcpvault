/**
 * "Security" callout on the home page. Lists recent vault-boundary
 * advisories and how to report a new one. Styled like UpdateCallout;
 * the Markdown counterpart is the "## Security" section in public/index.md.
 */
import { ShieldIcon } from "./icons";

const ADVISORIES_URL = "https://github.com/bitbonsai/mcpvault/security/advisories";

const ADVISORIES = [
  { id: "GHSA-2rq3-fph9-7r5q", fixedIn: "0.18.7", summary: <><code>move_file</code> could rename a non-note file to a note, and on Windows, short and stream names could reach restricted folders.</> },
  { id: "GHSA-mh7j-5mh9-pr4f", fixedIn: "0.18.6", summary: <>A symlink inside the vault could reach <code>.git</code> and <code>.obsidian</code>.</> },
  { id: "GHSA-6p6m-m29v-3gc6", fixedIn: "0.18.6", summary: <>Files without a note extension passed the note allowlist.</> },
  { id: "GHSA-rm42-xq32-mp8x", fixedIn: "0.18.5", summary: <>On Windows, a drive-qualified path could write outside the vault.</> },
];

export function SecurityCallout() {
  return (
    <section data-component="security-callout" aria-labelledby="security-heading">
      <div class="callout-inner">
        <div class="callout-icon">
          <ShieldIcon className="icon" />
        </div>
        <div class="callout-body">
          <h3 id="security-heading">Security</h3>
          <p>Use v0.18.7 or later. These advisories are fixed:</p>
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
    </section>
  );
}
