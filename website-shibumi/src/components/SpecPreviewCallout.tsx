/**
 * Homepage performance gains banner. Keeps `data-component="spec-preview-callout"`
 * and `#spec-confetti` so the existing layout, CSS, and confetti hook apply directly.
 */
import { ArrowRightIcon, ZapIcon } from "./icons";

export function SpecPreviewCallout() {
  return (
    <section data-component="spec-preview-callout" aria-label="MCPVault performance improvements">
      <div class="callout-inner" style="position:relative">
        <div id="spec-confetti" style="position:absolute;inset:0;pointer-events:none;z-index:20" aria-hidden="true"></div>
        <div class="callout-card">
          <div class="callout-row">
            <div class="callout-message">
              <span class="callout-icon">
                <ZapIcon className="icon" />
              </span>

              <p class="callout-text">
                <span class="callout-headline">
                  MCPVault is over 60% faster.
                </span>
                <br />
                <span class="callout-short">Search, tags, and stats.</span>
                <span class="callout-long">2.8× faster search, 2.9× faster tags, 4.2× faster stats. No index.</span>
              </p>
            </div>

            <a href="/benchmarks/" aria-label="See the MCPVault benchmarks" class="work-link">
              <span class="work-link-label">See the benchmarks</span>
              <ArrowRightIcon className="icon" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
