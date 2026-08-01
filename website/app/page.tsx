import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Executable application laws",
};

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main>
        <section className="hero wrap">
          <div className="hero-copy">
            <p className="eyebrow">
              Behavioural assurance for real applications
            </p>
            <h1>
              When your system tells five stories, make sure they{" "}
              <em>agree.</em>
            </h1>
            <p className="hero-lede">
              RuleReplay turns cross-system guarantees into executable laws,
              generates hostile scenarios, and returns the smallest replayable
              proof when a guarantee breaks.
            </p>
            <div className="hero-actions">
              <Link className="button button-primary" href="/docs/latest/getting-started">
                Start with RuleReplay
                <span aria-hidden="true">→</span>
              </Link>
              <Link className="button button-secondary" href="/docs/latest/choose-a-law">
                Choose the right law
              </Link>
            </div>
            <div className="install-line" aria-label="Installation command">
              <code>npm i -D @rulereplay/core @rulereplay/cli fast-check</code>
              <span>Node 20.11+</span>
            </div>
          </div>

          <div className="agreement-board" aria-label="RuleReplay parity law illustration">
            <div className="board-topline">
              <span>checkout.total-agrees</span>
              <span className="live-pill">47 worlds</span>
            </div>
            <div className="authority-grid">
              <article>
                <span>Cart UI</span>
                <strong>$101.00</strong>
              </article>
              <article>
                <span>Checkout API</span>
                <strong>$101.00</strong>
              </article>
              <article>
                <span>Receipt email</span>
                <strong>$101.00</strong>
              </article>
              <article>
                <span>Orders DB</span>
                <strong>$101.00</strong>
              </article>
            </div>
            <div className="board-rule">
              <span className="rule-mark" aria-hidden="true">✓</span>
              <div>
                <strong>Parity holds</strong>
                <small>All authorities agree after canonicalisation</small>
              </div>
              <code>8 ms</code>
            </div>
          </div>
        </section>

        <section className="proof-strip" aria-label="What RuleReplay produces">
          <div className="wrap proof-grid">
            <div>
              <strong>5</strong>
              <span>small, composable laws</span>
            </div>
            <div>
              <strong>1 seed</strong>
              <span>deterministic reproduction</span>
            </div>
            <div>
              <strong>TS + PHP</strong>
              <span>the same protocol and evidence</span>
            </div>
          </div>
        </section>

        <section className="section wrap">
          <div className="section-heading">
            <p className="eyebrow">A deliberately small vocabulary</p>
            <h2>Describe the promise, not the implementation.</h2>
            <p>
              Each law answers a different product question. Together they
              cover consistency, invariance, transformations, partial failure,
              and concurrency.
            </p>
          </div>
          <div className="law-grid">
            {[
              ["01", "Invariant", "What must always be true?", "invariant()"],
              ["02", "Metamorph", "Which changes preserve meaning?", "metamorph()"],
              ["03", "Parity", "Which authorities must agree?", "parity()"],
              ["04", "Atomic", "Which effects commit together?", "atomic()"],
              ["05", "Race", "How must contenders converge?", "race()"],
            ].map(([number, title, question, api]) => (
              <Link href="/docs/latest/choose-a-law" className="law-card" key={title}>
                <span>{number}</span>
                <h3>{title}</h3>
                <p>{question}</p>
                <code>{api}</code>
              </Link>
            ))}
          </div>
        </section>

        <section className="section wrap split-section">
          <div>
            <p className="eyebrow">A failing law is evidence</p>
            <h2>From a vague production risk to a precise replay.</h2>
            <p className="section-copy">
              Fast-check explores the input space. RuleReplay shrinks the failure,
              records the environment and behaviour fingerprint, and gives a
              person or coding agent one command to replay exactly what broke.
            </p>
            <Link className="text-link" href="/docs/latest/receipts-replay">
              Understand receipts and replay <span aria-hidden="true">→</span>
            </Link>
          </div>
          <div className="terminal">
            <div className="terminal-bar">
              <span /><span /><span />
              <small>rulereplay run</small>
            </div>
            <pre><code>{`FAIL checkout.receipt-matches-cart

seed       20260725
path       17:3:1
world      { discountCents: 500, items: [...] }

cart.totalCents      10100
receipt.totalCents   10900

receipt  .rulereplay/receipts/RULEREPLAY-0001.json
replay   npx rulereplay replay RULEREPLAY-0001`}</code></pre>
          </div>
        </section>

        <section className="section wrap adoption">
          <div className="section-heading">
            <p className="eyebrow">Fits the stack you already have</p>
            <h2>Start at one boundary. Expand when the proof earns it.</h2>
          </div>
          <div className="adoption-grid">
            <article>
              <span className="stack-label">TypeScript</span>
              <h3>Core + runner adapters</h3>
              <p>Vitest, Playwright, Next.js, PostgreSQL, MySQL, XState, and agent-ready receipts.</p>
              <Link href="/docs/latest/api-typescript">TypeScript API →</Link>
            </article>
            <article>
              <span className="stack-label">PHP 8.2+</span>
              <h3>Native law authoring</h3>
              <p>Framework-independent SDK with runnable Laravel and Symfony reference apps.</p>
              <Link href="/docs/latest/php">PHP guide →</Link>
            </article>
            <article>
              <span className="stack-label">Protocol v1</span>
              <h3>Portable by design</h3>
              <p>A conformance contract for future Python, Ruby, Java, and Go workers.</p>
              <Link href="/docs/latest/protocol">Protocol guide →</Link>
            </article>
          </div>
        </section>

        <section className="cta">
          <div className="wrap cta-inner">
            <div>
              <p className="eyebrow">Make contradictions executable</p>
              <h2>Write the first law around the risk your unit tests miss.</h2>
            </div>
            <Link className="button button-light" href="/docs/latest/getting-started">
              Read the quickstart <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>
      </main>
      <footer className="site-footer">
        <div className="wrap footer-inner">
          <span><b>RuleReplay</b> · executable application laws</span>
          <nav aria-label="Footer">
            <Link href="/docs/latest/getting-started">Docs</Link>
            <Link href="/docs/latest/releases">Releases</Link>
            <Link href="/docs/latest/support-security">Support</Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
