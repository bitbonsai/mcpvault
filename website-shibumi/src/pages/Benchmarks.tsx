/**
 * Benchmarks page: stdio performance comparison (v0.18.9 vs current).
 */
import { BenchmarkCharts } from "../components/BenchmarkCharts";
import { Footer } from "../components/Footer";
import { Nav } from "../components/Nav";
import { Layout } from "../layouts/Layout";

const SCRIPTS_URL = "https://github.com/bitbonsai/mcpvault/tree/main/benchmarks";
const MCP2_DOC_URL = "https://github.com/bitbonsai/mcpvault/blob/main/docs/mcp-v2-benchmarks.md";

interface FaqItem {
  q: string;
  a: unknown;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    q: "Did you add a cache, database, or file watcher?",
    a: "No. Every call reads straight from disk. The speedup comes from deleting duplicate regex checks and batching filesystem calls.",
  },
  {
    q: "Why did cold start and tools/list stay flat?",
    a: "Neither scans the vault. Cold start measures Node startup and the MCP handshake. tools/list returns static schemas.",
  },
  {
    q: "Is this a synthetic vault?",
    a: "Yes. 2,000 notes across 50 folders plus one 200 KB note, warm in the OS file cache. Numbers vary with vault size and disk speed. Run benchmarks/bench-perf.mjs on your own vault to verify.",
  },
  {
    q: "Where are the MCP v2 compatibility benchmarks?",
    a: (
      <>
        Archived in{" "}
        <a href={MCP2_DOC_URL} target="_blank" rel="noopener noreferrer">
          docs/mcp-v2-benchmarks.md
        </a>
        .
      </>
    ),
  },
];

export interface BenchmarksPageProps {
  currentPath: string;
  version: string;
}

export function BenchmarksPage({ currentPath, version }: BenchmarksPageProps) {
  return (
    <Layout
      title="Benchmarks"
      description="Stdio benchmarks comparing MCPVault v0.18.9 with v0.19.0 on a 2,001-note vault."
      canonical="https://mcpvault.org/benchmarks/"
      page="benchmarks"
      pageStylesheet="/styles/benchmarks.css"
      clientScript="/client/alpine.js"
      version={version}
    >
      <Nav currentPath={currentPath} version={version} />

      <main id="main-content" data-component="benchmarks">
        <section class="bench-section bench-hero">
          <div class="bench-container">
            <h1>Performance benchmarks</h1>
            <p>
              Before-and-after stdio benchmarks comparing v0.18.9 with v0.19.0 on a 2,001-note vault. No index, no
              cache, no daemon.
            </p>

            <aside class="bench-tldr" aria-label="Summary">
              <p class="bench-tldr-label">TL;DR</p>
              <p>
                Vault scans are over 60% faster. <code>search_notes</code> dropped from 43.9 to 15.7 ms (2.8×),{" "}
                <code>list_all_tags</code> from 89.1 to 30.6 ms (2.9×), and <code>get_vault_stats</code> from 46.9 to
                11.3 ms (4.2×).
              </p>
            </aside>
          </div>
        </section>

        <section class="bench-section" aria-label="Benchmark results">
          <div class="bench-container">
            <BenchmarkCharts />
          </div>
        </section>

        <section class="bench-section">
          <div class="bench-container bench-prose">
            <div>
              <h2>What changed</h2>
              <ul>
                <li>Deleted 10 default regex globs in <code>PathFilter</code> that duplicated segment checks.</li>
                <li>Pruned restricted, excluded, and out-of-prefix directories before recursing in <code>search_notes</code>.</li>
                <li>Batched directory reads and <code>stat()</code> calls (32 concurrent) in search, tag scans, and vault stats.</li>
                <li>Skipped YAML parsing in <code>list_all_tags</code> when a note has no frontmatter header.</li>
                <li>Read only the first 16 bytes in <code>get_notes_info</code> instead of loading full notes.</li>
              </ul>
            </div>

            <div>
              <h2>Method</h2>
              <p>
                Each build spawns <code>mcpvault &lt;vault&gt; --read-only</code> over stdio against one 2,001-note
                vault (50 folders, 2,000 notes, one 200 KB note). Measured 2026-12-12 on Linux, Node 26.15.0.
              </p>
              <p>
                Cold start is the median of 8 connect cycles. Per-request numbers are medians on a warm connection after
                one warmup call (50 runs for fast tools, 30 for stats, 20 for tags and search). Run{" "}
                <a href={SCRIPTS_URL} target="_blank" rel="noopener noreferrer">
                  benchmarks/bench-perf.mjs
                </a>{" "}
                on your own vault to reproduce.
              </p>
            </div>
          </div>
        </section>

        <section class="bench-section bench-faq" aria-label="Frequently asked questions">
          <div class="bench-container">
            <h2>Questions</h2>
            <div class="bench-faq-list">
              {FAQ_ITEMS.map((item) => (
                <details>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <Footer />
      </main>
    </Layout>
  );
}
