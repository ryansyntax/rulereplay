export const VIEWER_STYLES = String.raw`
:root {
  color-scheme: light;
  --bg: #f5f6f8;
  --surface: #ffffff;
  --surface-muted: #f7f8fa;
  --surface-strong: #eef0f4;
  --ink: #16191f;
  --ink-muted: #5f6672;
  --border: #e4e7ec;
  --border-strong: #c9cfd9;
  --accent: #5b4bdb;
  --accent-soft: #efedfc;
  --danger: #b42335;
  --danger-soft: #fdf0f1;
  --success: #147a4b;
  --success-soft: #eaf7f0;
  --warning: #8a5a00;
  --warning-soft: #fdf5df;
  --neutral-soft: #eff1f5;
  --group-1: #2a78d6;
  --group-1-soft: #e9f1fb;
  --group-2: #eb6834;
  --group-2-soft: #fdeee6;
  --group-3: #1baf7a;
  --group-3-soft: #e7f7f0;
  --shadow: 0 1px 2px rgba(16, 20, 28, .04), 0 8px 24px rgba(16, 20, 28, .04);
  --mono: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  --sans: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0e1015;
  --surface: #181b22;
  --surface-muted: #1d212a;
  --surface-strong: #252a35;
  --ink: #f0f2f6;
  --ink-muted: #a3abb9;
  --border: #2b303b;
  --border-strong: #454d5c;
  --accent: #a99cff;
  --accent-soft: #2b2750;
  --danger: #ff8b98;
  --danger-soft: #3b2027;
  --success: #6bd6a0;
  --success-soft: #173629;
  --warning: #f1c66d;
  --warning-soft: #392f1c;
  --neutral-soft: #262b35;
  --group-1: #3987e5;
  --group-1-soft: #17273c;
  --group-2: #d95926;
  --group-2-soft: #38211a;
  --group-3: #199e70;
  --group-3-soft: #14322a;
  --shadow: 0 1px 2px rgba(0, 0, 0, .25), 0 12px 32px rgba(0, 0, 0, .2);
}

* { box-sizing: border-box; }
html { background: var(--bg); scroll-behavior: smooth; }
body {
  margin: 0;
  min-width: 320px;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 14.5px;
  line-height: 1.55;
  text-rendering: optimizeLegibility;
}
button, input, summary { font: inherit; }
button { color: inherit; }
a { color: var(--accent); text-underline-offset: 3px; }
code, pre, .mono { font-family: var(--mono); }
pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 2;
}

.stack-gap-sm { margin-top: 8px; }
.stack-gap-md { margin-top: 14px; }
.stack-gap-lg { margin-top: 20px; }
.clipboard-fallback {
  position: fixed;
  inset: 0 auto auto 0;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.skip-link {
  position: fixed;
  z-index: 100;
  top: 10px;
  left: 10px;
  transform: translateY(-150%);
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--ink);
  color: var(--surface);
}
.skip-link:focus { transform: none; }
.app-shell { min-height: 100vh; }
.topbar {
  position: sticky;
  z-index: 20;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 52px;
  padding: 0 28px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 86%, transparent);
  background: color-mix(in srgb, var(--bg) 86%, transparent);
  backdrop-filter: blur(14px);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: -.01em;
}
.brand-mark {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 7px;
  background: var(--accent);
  color: white;
  font-family: var(--mono);
  font-size: 11px;
}
.top-actions { display: flex; gap: 8px; align-items: center; }
.icon-button, .button, .copy-button, .timeline-event {
  border: 1px solid var(--border);
  background: var(--surface);
  cursor: pointer;
}
.icon-button {
  min-width: 34px;
  min-height: 34px;
  border-radius: 8px;
}
.button, .copy-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 5px 11px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
}
.button:hover, .copy-button:hover, .icon-button:hover {
  border-color: var(--border-strong);
  background: var(--surface-muted);
}
.button.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
.button.primary:hover { filter: brightness(1.08); }
button:focus-visible, a:focus-visible, summary:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--accent) 35%, transparent);
  outline-offset: 2px;
}

.page {
  width: min(1160px, calc(100% - 40px));
  margin: 0 auto;
  padding: 34px 0 72px;
}
h1, h2, h3, p { margin-top: 0; }
h1 {
  max-width: 860px;
  margin-bottom: 10px;
  font-size: clamp(23px, 3vw, 32px);
  font-weight: 720;
  letter-spacing: -.03em;
  line-height: 1.16;
}
h2 {
  margin-bottom: 4px;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: -.015em;
}
h3 {
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -.005em;
}
.eyebrow {
  margin: 0 0 8px;
  color: var(--ink-muted);
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .04em;
}
.eyebrow strong { color: var(--ink); font-weight: 700; }
.lede, .section-intro {
  color: var(--ink-muted);
  max-width: 760px;
}
.lede { margin-bottom: 0; font-size: 15px; }
.section-intro { font-size: 13px; }
.finding-time {
  margin: 10px 0 0;
  color: var(--ink-muted);
  font-family: var(--mono);
  font-size: 11px;
}

.finding-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 28px;
  align-items: start;
  padding-bottom: 22px;
}
.finding-side {
  display: grid;
  justify-items: end;
  gap: 4px;
  padding-top: 4px;
}
.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 25px;
  padding: 2px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink-muted);
  font-size: 11.5px;
  font-weight: 650;
  white-space: nowrap;
}
.badge::before {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  content: "";
}
.badge.danger { border-color: color-mix(in srgb, var(--danger) 25%, var(--border)); background: var(--danger-soft); color: var(--danger); }
.badge.success { border-color: color-mix(in srgb, var(--success) 25%, var(--border)); background: var(--success-soft); color: var(--success); }
.badge.warning { border-color: color-mix(in srgb, var(--warning) 25%, var(--border)); background: var(--warning-soft); color: var(--warning); }
.badge.accent { border-color: color-mix(in srgb, var(--accent) 25%, var(--border)); background: var(--accent-soft); color: var(--accent); }

.card, .section {
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow);
}
.section {
  margin-bottom: 16px;
  padding: 22px 24px;
}
.section-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;
}
.section-heading p { margin-bottom: 0; }
.heading-badges { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.kicker {
  display: block;
  margin-bottom: 4px;
  color: var(--ink-muted);
  font-size: 10.5px;
  font-weight: 750;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.what-broke { padding: 0; overflow: hidden; }
.what-broke .expected-observed { border: 0; border-radius: 0; }
.expected-observed {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--border);
}
.expectation {
  min-width: 0;
  padding: 16px 20px;
  background: var(--surface);
}
.expectation p { margin: 0; font-size: 14px; }
.expectation.observed {
  background: var(--danger-soft);
  box-shadow: inset 3px 0 0 var(--danger);
}
.expectation.observed .kicker { color: var(--danger); }

.proof-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(280px, .72fr);
  gap: 16px;
  margin-bottom: 16px;
}
.proof-layout > .section { margin: 0; }
.minimal-proof {
  align-self: start;
  position: sticky;
  top: 68px;
}
.fact-list, .ordered-proof {
  margin: 0;
  padding: 0;
  list-style: none;
}
.fact-list li {
  display: grid;
  grid-template-columns: minmax(90px, .55fr) minmax(0, 1fr);
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
  font-size: 12.5px;
}
.fact-list li:last-child { border-bottom: 0; }
.fact-list strong { font-weight: 620; }
.fact-list span { min-width: 0; color: var(--ink-muted); overflow-wrap: anywhere; font-family: var(--mono); font-size: 12px; }
.proof-block { margin-top: 18px; }
.proof-block:first-of-type { margin-top: 12px; }
.actor-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ordered-proof {
  counter-reset: proof;
}
.ordered-proof li {
  position: relative;
  padding: 4px 0 4px 28px;
  color: var(--ink-muted);
  font-size: 13px;
}
.ordered-proof li::before {
  position: absolute;
  top: 6px;
  left: 0;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
  color: var(--ink);
  content: counter(proof);
  counter-increment: proof;
  font-family: var(--mono);
  font-size: 10px;
}
.contradiction {
  padding: 11px 13px;
  border-left: 3px solid var(--danger);
  border-radius: 6px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12.5px;
  font-weight: 620;
}
.proof-actions { display: flex; gap: 8px; margin-top: 18px; }

.code-panel {
  overflow: auto;
  padding: 13px 15px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-muted);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.55;
}
.boundary-view {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 30px minmax(0, 1fr);
  gap: 14px;
  align-items: stretch;
}
.boundary-panel {
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-muted);
}
.boundary-panel.failed { border-color: color-mix(in srgb, var(--danger) 32%, var(--border)); background: var(--danger-soft); }
.boundary-divider { display: grid; place-items: center; color: var(--danger); font-weight: 800; }
.transform-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 140px minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
}
.transform-arrow {
  display: grid;
  place-items: center;
  min-height: 110px;
  padding: 12px;
  color: var(--accent);
  text-align: center;
  font-size: 12px;
  font-weight: 700;
}
.transform-arrow span { display: block; font-size: 24px; line-height: 1; }
.missing-note, .notice {
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--ink-muted);
  font-size: 12px;
}
.notice {
  border-color: color-mix(in srgb, var(--warning) 30%, var(--border));
  background: var(--warning-soft);
  color: var(--warning);
}
.callout {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 13px 15px;
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
  background: var(--surface-muted);
  color: var(--ink-muted);
  font-size: 13px;
}
.callout code {
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
}

/* Agreement-group diagram (parity) */
.parity-groups {
  display: flex;
  gap: 12px;
  align-items: stretch;
  margin-bottom: 18px;
}
.parity-groups .group-vs {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  color: var(--danger);
  font-size: 19px;
  font-weight: 800;
}
.group-card {
  flex: 1 1 0;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--surface-muted);
}
.group-card.group-1 { border-color: color-mix(in srgb, var(--group-1) 38%, var(--border)); background: var(--group-1-soft); }
.group-card.group-2 { border-color: color-mix(in srgb, var(--group-2) 38%, var(--border)); background: var(--group-2-soft); }
.group-card.group-3 { border-color: color-mix(in srgb, var(--group-3) 38%, var(--border)); background: var(--group-3-soft); }
.group-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 720;
}
.group-count { margin: 2px 0 10px; color: var(--ink-muted); font-size: 11.5px; }
.group-dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--ink-muted);
}
.group-dot.group-1 { background: var(--group-1); }
.group-dot.group-2 { background: var(--group-2); }
.group-dot.group-3 { background: var(--group-3); }
.authority-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-size: 12px;
  font-weight: 620;
  white-space: nowrap;
}
.group-chips { display: flex; flex-wrap: wrap; gap: 6px; }

/* Field-by-field comparison matrix */
.matrix-wrap { overflow-x: auto; }
.parity-matrix {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  font-size: 13px;
}
.parity-matrix th, .parity-matrix td {
  padding: 9px 13px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.parity-matrix tr:last-child td { border-bottom: 0; }
.parity-matrix thead th {
  background: var(--surface-muted);
  font-size: 11px;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--ink-muted);
}
.parity-matrix thead .matrix-group-head {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink);
  letter-spacing: normal;
  text-transform: none;
  font-size: 12.5px;
  font-weight: 720;
}
.matrix-group-sub {
  display: block;
  margin-top: 1px;
  color: var(--ink-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: normal;
  text-transform: none;
}
.parity-matrix td code, .parity-matrix td pre {
  font-size: 12px;
  overflow-wrap: anywhere;
  background: none;
  border: 0;
  padding: 0;
}
.parity-matrix .matrix-field { font-family: var(--mono); font-size: 12px; }
.parity-matrix tr.matrix-diff td { background: var(--danger-soft); }
.parity-matrix tr.matrix-diff .matrix-field { color: var(--danger); font-weight: 700; }
.parity-matrix tr.matrix-diff td:first-child { box-shadow: inset 3px 0 0 var(--danger); }
.parity-matrix tr.matrix-match td { color: var(--ink-muted); }
.matrix-flag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--danger);
  font-size: 11px;
  font-weight: 720;
  text-transform: uppercase;
  letter-spacing: .05em;
}
.matrix-flag::before { content: "≠"; font-size: 13px; }
.matrix-flag.match { color: var(--ink-muted); }
.matrix-flag.match::before { content: "="; }
.matrix-toggle-row td { padding: 0; background: var(--surface-muted); }
.matrix-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px;
  border: 0;
  background: none;
  color: var(--ink-muted);
  cursor: pointer;
  font-size: 12px;
  font-weight: 650;
}
.matrix-toggle:hover { color: var(--ink); }
.matrix-footnote { margin: 10px 0 0; color: var(--ink-muted); font-size: 11.5px; }

.data-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  font-size: 13px;
}
.data-table th, .data-table td {
  padding: 10px 13px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.data-table th {
  background: var(--surface-muted);
  color: var(--ink-muted);
  font-size: 11px;
  font-weight: 750;
  letter-spacing: .05em;
  text-transform: uppercase;
}
.data-table tr:last-child td { border-bottom: 0; }
.data-table code { font-size: 12px; overflow-wrap: anywhere; }
.group-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 700;
}
.state::before { width: 7px; height: 7px; border-radius: 50%; background: currentColor; content: ""; }
.state.committed { color: var(--success); }
.state.rolled-back { color: var(--ink-muted); }
.state.partial { color: var(--danger); }
.state.unknown { color: var(--warning); }

.timeline-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.timeline-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-muted);
}
.control-check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 0 5px;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 600;
}
.control-check input { width: 15px; height: 15px; accent-color: var(--accent); }
.timeline-progress { margin: 0 0 12px; color: var(--ink-muted); font-family: var(--mono); font-size: 11px; }
.timeline {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
}
.timeline::before {
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 18px;
  width: 1px;
  background: var(--border-strong);
  content: "";
}
.timeline li { position: relative; padding: 0 0 8px 46px; }
.timeline-event {
  position: relative;
  display: grid;
  width: 100%;
  grid-template-columns: 110px minmax(0, 1fr) auto;
  gap: 12px;
  align-items: baseline;
  padding: 10px 13px;
  border-radius: 9px;
  text-align: left;
}
.timeline-event::before {
  position: absolute;
  top: 13px;
  left: -36px;
  display: grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 1px var(--border-strong);
  content: attr(data-step);
  color: white;
  font-family: var(--mono);
  font-size: 8px;
}
.timeline-event:hover, .timeline-event[aria-selected="true"] {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border));
  background: var(--accent-soft);
}
.timeline-event.violation {
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
  background: var(--danger-soft);
}
.timeline-event.violation::before { background: var(--danger); }
.event-actor { color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.event-label { font-weight: 650; }
.event-kind { color: var(--ink-muted); font-family: var(--mono); font-size: 10px; text-transform: uppercase; }
.event-details {
  margin: 3px 0 10px 46px;
  padding: 13px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-muted);
  font-size: 13px;
}
.event-details[hidden] { display: none; }
.event-source {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.event-source p { margin: 0; }

.shrink-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 18px;
}
.metric {
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-muted);
}
.metric strong { display: block; font-size: 19px; letter-spacing: -.02em; }
.metric span { color: var(--ink-muted); font-size: 11px; }
.shrink-ladder { margin: 0; padding: 0; list-style: none; }
.shrink-step {
  position: relative;
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 16px;
  padding: 13px 0 22px;
  border-bottom: 1px solid var(--border);
}
.shrink-step:last-child { border-bottom: 0; padding-bottom: 5px; }
.shrink-step:not(:last-child)::after {
  position: absolute;
  bottom: -13px;
  left: 80px;
  z-index: 2;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
  color: var(--accent);
  content: "↓";
}
.step-title { font-weight: 700; }
.step-path { color: var(--ink-muted); font-family: var(--mono); font-size: 11px; }
.complexity-line { color: var(--ink-muted); font-family: var(--mono); font-size: 11px; }
.shrink-detail { color: var(--ink-muted); }
.shrink-quiet {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 14px;
  color: var(--ink-muted);
  font-size: 13px;
}
.shrink-quiet .complexity-line { font-size: 11px; }
.two-column {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
}

.status-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 16px;
}
.status-grid .section { margin: 0; }
.status-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.status-title h2 { margin: 0; }
.status-detail { color: var(--ink-muted); font-size: 13px; }
.metadata-list { margin: 12px 0 0; padding: 0; list-style: none; }
.metadata-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 0;
  border-top: 1px solid var(--border);
  font-size: 12px;
}
.metadata-list span:first-child { color: var(--ink-muted); flex: none; }
.metadata-list code { min-width: 0; overflow-wrap: anywhere; text-align: right; }
.metadata-list .copy-button { flex: none; min-height: 24px; padding: 2px 8px; font-size: 11px; }
.tier-list { margin: 12px 0 0; padding: 0; list-style: none; }
.tier-list li {
  display: grid;
  grid-template-columns: 100px 1fr;
  gap: 10px;
  padding: 6px 0;
  border-top: 1px solid var(--border);
  font-size: 12px;
}
.tier-list li:first-child { border-top: 0; }
.tier-list .not-recorded { color: var(--ink-muted); }
.tier-muted {
  margin: 10px 0 0;
  color: var(--ink-muted);
  font-size: 12px;
}
.promotion-path {
  display: flex;
  flex-wrap: wrap;
  gap: 22px;
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
}
.promotion-path li {
  position: relative;
  font-family: var(--mono);
  font-size: 11px;
}
.promotion-path li:not(:last-child)::after {
  position: absolute;
  left: calc(100% + 7px);
  color: var(--ink-muted);
  content: "→";
}

.replay-grid {
  display: grid;
  grid-template-columns: minmax(240px, .75fr) minmax(0, 1.6fr);
  gap: 20px;
  align-items: start;
}
.repair-observations { margin-bottom: 16px; }
.boundary-panel.repaired {
  border-color: color-mix(in srgb, var(--success) 35%, var(--border));
  background: var(--success-soft);
}
.repair-error {
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 12px;
  font-weight: 620;
}
.repair-pass {
  margin: 12px 0 0;
  color: var(--success);
  font-size: 12px;
  font-weight: 620;
}
.repair-diff { margin-top: 16px; }
.world-transform { margin-bottom: 12px; }

.evidence-list { display: grid; gap: 8px; }
.artifact-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.artifact-card {
  overflow: hidden;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-muted);
}
.artifact-heading {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.artifact-card img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 560px;
  border: 1px solid var(--border);
  border-radius: 6px;
  object-fit: contain;
}
.artifact-text { max-height: 360px; }
details.evidence {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-muted);
}
details.evidence summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 14px;
  cursor: pointer;
  list-style: none;
  font-size: 13px;
  font-weight: 650;
}
details.evidence summary::-webkit-details-marker { display: none; }
details.evidence summary::after { content: "+"; color: var(--ink-muted); font-size: 17px; }
details.evidence[open] summary::after { content: "−"; }
.evidence-body {
  padding: 0 14px 14px;
  border-top: 1px solid var(--border);
}
.evidence-note { margin: 12px 0; color: var(--ink-muted); font-size: 12px; }
.evidence-path { overflow-wrap: anywhere; font-family: var(--mono); font-size: 12px; }
.source-list {
  display: grid;
  gap: 8px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.source-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}
.source-list li:last-child { border-bottom: 0; }
.raw-wrap { position: relative; }
.raw-wrap .copy-button { position: absolute; top: 8px; right: 8px; }
.raw-json { max-height: 520px; padding-top: 45px; }
.share-warning {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin-top: 16px;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, var(--border));
  border-radius: 9px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 12px;
}
.page-footer { padding: 10px 0; color: var(--ink-muted); font-size: 12px; text-align: center; }
.sr-only {
  position: absolute !important;
  width: 1px !important;
  height: 1px !important;
  padding: 0 !important;
  margin: -1px !important;
  overflow: hidden !important;
  clip: rect(0, 0, 0, 0) !important;
  white-space: nowrap !important;
  border: 0 !important;
}

.topbar-leading {
  display: flex;
  align-items: center;
  gap: 18px;
}
.back-link {
  color: var(--ink-muted);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}
.back-link:hover { color: var(--ink); }
.project-header {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 30px;
  padding-bottom: 24px;
}
.project-header h1 { margin-bottom: 10px; }
.project-header .lede { margin-bottom: 0; }
.project-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(136px, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}
.stat-card {
  display: grid;
  gap: 1px;
  min-height: 86px;
  align-content: center;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: var(--shadow);
}
.stat-card strong {
  font-size: 25px;
  letter-spacing: -.03em;
}
.stat-card span {
  color: var(--ink-muted);
  font-size: 11.5px;
}
.danger-stat strong { color: var(--danger); }
.success-stat strong { color: var(--success); }
.warning-stat strong { color: var(--warning); }
.project-section-heading { align-items: end; }
.finding-count {
  margin: 0;
  color: var(--ink-muted);
  font-size: 13px;
}
.project-filters {
  display: grid;
  grid-template-columns: minmax(220px, 1.5fr) repeat(4, minmax(125px, 1fr)) auto;
  gap: 10px;
  align-items: end;
  margin: 0 0 16px;
}
.project-filters label {
  display: grid;
  gap: 5px;
  color: var(--ink-muted);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .04em;
  text-transform: uppercase;
}
.project-filters input,
.project-filters select {
  width: 100%;
  min-height: 36px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  letter-spacing: normal;
  text-transform: none;
}
.project-filters input:focus-visible,
.project-filters select:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--accent) 35%, transparent);
  outline-offset: 1px;
}
.project-table-wrap { overflow-x: auto; }
.project-table { min-width: 1080px; }
.project-table th:first-child,
.project-table td:first-child { width: 148px; }
.project-table time {
  color: var(--ink-muted);
  font-family: var(--mono);
  font-size: 11px;
  white-space: nowrap;
}
.finding-link { font-weight: 700; }
.table-subtitle {
  display: block;
  margin-top: 4px;
  color: var(--ink-muted);
  font-size: 11px;
  font-weight: 450;
  line-height: 1.4;
}
.empty-state {
  padding: 42px 20px;
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
  color: var(--ink-muted);
  text-align: center;
}
.empty-state h3 {
  margin-bottom: 5px;
  color: var(--ink);
}
.empty-state p { margin-bottom: 0; }
.project-columns {
  display: grid;
  grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
  gap: 16px;
  margin-top: 16px;
}
.recurring-list { display: grid; gap: 9px; }
.recurring-card {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-muted);
}
.recurring-card p { margin: 7px 0 0; }
.finding-id-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
  margin-top: 10px;
  font-family: var(--mono);
  font-size: 11px;
}
.history-table { min-width: 620px; }
.warning-section {
  border-color: color-mix(in srgb, var(--warning) 38%, var(--border));
}

@media (max-width: 960px) {
  .finding-header { grid-template-columns: 1fr; }
  .finding-side { justify-items: start; }
  .badges { justify-content: flex-start; }
  .proof-layout, .status-grid, .replay-grid { grid-template-columns: 1fr; }
  .minimal-proof { position: static; align-self: stretch; }
  .shrink-summary { grid-template-columns: repeat(2, 1fr); }
  .project-stats { grid-template-columns: repeat(3, 1fr); }
  .project-filters { grid-template-columns: repeat(2, 1fr); }
  .project-columns { grid-template-columns: 1fr; }
}
@media (max-width: 700px) {
  .topbar { padding: 0 15px; }
  .topbar-leading { gap: 9px; }
  .back-link { font-size: 0; }
  .back-link::before { content: "←"; font-size: 16px; }
  [data-report-mode] { display: none; }
  .page { width: min(100% - 24px, 1160px); padding-top: 22px; }
  .project-header { display: block; }
  .project-header .finding-time { margin-top: 13px; }
  .project-stats { grid-template-columns: repeat(2, 1fr); }
  .project-filters { grid-template-columns: 1fr; }
  .section { padding: 16px; }
  .expected-observed, .two-column, .boundary-view, .transform-grid { grid-template-columns: 1fr; }
  .parity-groups { flex-direction: column; }
  .parity-groups .group-vs { width: auto; min-height: 26px; }
  .boundary-divider { transform: rotate(90deg); }
  .transform-arrow { min-height: 60px; }
  .transform-arrow span { transform: rotate(90deg); }
  .shrink-step { grid-template-columns: 1fr; gap: 6px; }
  .shrink-step:not(:last-child)::after { left: 14px; }
  .timeline-event { grid-template-columns: 1fr; gap: 3px; }
  .data-table { display: block; overflow-x: auto; }
  h1 { font-size: 24px; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
    transition-duration: .001ms !important;
    animation-duration: .001ms !important;
    animation-iteration-count: 1 !important;
  }
}

@media print {
  :root { --bg: #fff; --surface: #fff; --surface-muted: #f7f7f7; --ink: #000; --ink-muted: #444; --border: #bbb; --shadow: none; }
  .topbar, .copy-button, .button, .icon-button, .proof-actions, .matrix-toggle-row { display: none !important; }
  .page { width: 100%; padding: 0; }
  .minimal-proof { position: static; }
  .section, .card { break-inside: avoid; box-shadow: none; }
  details.evidence:not([open]) { display: none; }
  .event-details[hidden] { display: block; }
  [data-timeline-item][hidden] { display: list-item !important; }
  [data-matrix-match][hidden] { display: table-row !important; }
}
`;

export const VIEWER_SCRIPT = String.raw`
(() => {
  const root = document.documentElement;
  const themeButton = document.querySelector('[data-theme-toggle]');
  const preferred = () =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  let saved;
  try { saved = window.localStorage.getItem('rulereplay-theme'); } catch {}
  const initial = saved === 'dark' || saved === 'light' ? saved : preferred();
  root.dataset.theme = initial;
  const updateThemeLabel = () => {
    if (!themeButton) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    themeButton.setAttribute('aria-label', 'Use ' + next + ' theme');
    themeButton.textContent = root.dataset.theme === 'dark' ? '☀' : '◐';
  };
  updateThemeLabel();
  themeButton?.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { window.localStorage.setItem('rulereplay-theme', root.dataset.theme); } catch {}
    updateThemeLabel();
  });

  document.querySelectorAll('template[data-lazy-json]').forEach((template) => {
    const details = template.closest('details');
    const materialize = () => {
      if (!template.isConnected) return;
      template.replaceWith(template.content.cloneNode(true));
    };
    if (details?.open) materialize();
    details?.addEventListener('toggle', () => {
      if (details.open) materialize();
    });
  });

  document.querySelectorAll('[data-matrix-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      const table = button.closest('table');
      if (!table) return;
      const expanded = button.getAttribute('aria-expanded') === 'true';
      table.querySelectorAll('[data-matrix-match]').forEach((row) => {
        row.hidden = expanded;
      });
      button.setAttribute('aria-expanded', String(!expanded));
      const showLabel = button.getAttribute('data-label-show') || 'Show matching fields';
      const hideLabel = button.getAttribute('data-label-hide') || 'Hide matching fields';
      button.textContent = expanded ? showLabel : hideLabel;
    });
  });

  const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'clipboard-fallback';
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  };
  document.querySelectorAll('[data-copy-target]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.getAttribute('data-copy-target');
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      const original = button.textContent;
      try {
        await copyText(target.textContent || '');
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Copy failed';
      }
      window.setTimeout(() => { button.textContent = original; }, 1600);
    });
  });
  document.querySelectorAll('[data-copy-text]').forEach((button) => {
    button.addEventListener('click', async () => {
      const text = button.getAttribute('data-copy-text') || '';
      const original = button.textContent;
      try {
        await copyText(text);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Copy failed';
      }
      window.setTimeout(() => { button.textContent = original; }, 1600);
    });
  });

  document.querySelector('[data-download-report]')?.addEventListener('click', () => {
    const button = document.querySelector('[data-download-report]');
    const filename = button?.getAttribute('data-filename') || 'rulereplay-finding.html';
    const documentCopy = document.documentElement.cloneNode(true);
    documentCopy.querySelector('[data-download-report]')?.remove();
    const mode = documentCopy.querySelector('[data-report-mode]');
    if (mode) {
      mode.className = 'badge';
      mode.textContent = 'Static report';
    }
    const bodyCopy = documentCopy.querySelector('body');
    bodyCopy?.removeAttribute('data-source-endpoint');
    bodyCopy?.removeAttribute('data-source-token');
    documentCopy.querySelectorAll('[data-open-source]').forEach((button) => button.remove());
    const policy = documentCopy.querySelector('meta[http-equiv="Content-Security-Policy"]');
    if (policy) {
      policy.setAttribute(
        'content',
        (policy.getAttribute('content') || '').replace("connect-src 'self'", "connect-src 'none'")
      );
    }
    const source = '<!doctype html>\n' + documentCopy.outerHTML;
    const blob = new Blob([source], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  });

  const events = Array.from(document.querySelectorAll('[data-timeline-event]'));
  const items = Array.from(document.querySelectorAll('[data-timeline-item]'));
  const meaningfulOnly = document.querySelector('[data-meaningful-only]');
  const showState = document.querySelector('[data-show-state]');
  const previous = document.querySelector('[data-event-previous]');
  const nextButton = document.querySelector('[data-event-next]');
  const play = document.querySelector('[data-event-play]');
  const reset = document.querySelector('[data-event-reset]');
  let selected = null;
  let playback;
  const visibleEvents = () =>
    events.filter((button) => !button.closest('[data-timeline-item]')?.hidden);
  const selectEvent = (button) => {
    if (!button || button.closest('[data-timeline-item]')?.hidden) return;
    selected = button;
    const id = button.getAttribute('data-timeline-event');
    events.forEach((candidate) => {
      const selected = candidate === button;
      candidate.setAttribute('aria-selected', String(selected));
      const candidateId = candidate.getAttribute('data-timeline-event');
      const panel = candidateId
        ? document.querySelector('[data-event-panel="' + CSS.escape(candidateId) + '"]')
        : null;
      if (panel) panel.hidden = !selected;
    });
    if (id) {
      const status = document.querySelector('[data-event-status]');
      const visible = visibleEvents();
      const position = visible.indexOf(button) + 1;
      if (status) {
        status.textContent =
          'Selected event ' + String(position) + ' of ' + String(visible.length) +
          ': ' + (button.querySelector('.event-label')?.textContent || id);
      }
    }
  };
  const stopPlayback = () => {
    if (playback !== undefined) window.clearInterval(playback);
    playback = undefined;
    if (play) play.textContent = 'Play';
  };
  const move = (direction) => {
    const visible = visibleEvents();
    if (visible.length === 0) return;
    const index = Math.max(0, visible.indexOf(selected));
    const target = visible[
      Math.min(
        visible.length - 1,
        Math.max(0, index + direction)
      )
    ];
    if (target) {
      selectEvent(target);
      target.focus();
    }
  };
  const applyEventFilter = () => {
    const onlyMeaningful = meaningfulOnly?.checked !== false;
    items.forEach((item) => {
      item.hidden =
        onlyMeaningful && item.getAttribute('data-meaningful') !== 'true';
    });
    const visible = visibleEvents();
    if (!selected || selected.closest('[data-timeline-item]')?.hidden) {
      selectEvent(visible[0]);
    } else {
      selectEvent(selected);
    }
    previous?.toggleAttribute('disabled', visible.length < 2);
    nextButton?.toggleAttribute('disabled', visible.length < 2);
    play?.toggleAttribute('disabled', visible.length < 2);
  };
  events.forEach((button) => {
    button.addEventListener('click', () => selectEvent(button));
    button.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const visible = visibleEvents();
      const target =
        event.key === 'Home'
          ? visible[0]
          : event.key === 'End'
            ? visible.at(-1)
            : visible[
                Math.min(
                  visible.length - 1,
                  Math.max(
                    0,
                    visible.indexOf(button) +
                      (event.key === 'ArrowDown' ? 1 : -1)
                  )
                )
              ];
      target?.focus();
      if (target) selectEvent(target);
    });
  });
  previous?.addEventListener('click', () => {
    stopPlayback();
    move(-1);
  });
  nextButton?.addEventListener('click', () => {
    stopPlayback();
    move(1);
  });
  reset?.addEventListener('click', () => {
    stopPlayback();
    const first = visibleEvents()[0];
    if (first) {
      selectEvent(first);
      first.focus();
    }
  });
  play?.addEventListener('click', () => {
    if (playback !== undefined) {
      stopPlayback();
      return;
    }
    play.textContent = 'Pause';
    const interval = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 1400
      : 850;
    playback = window.setInterval(() => {
      const visible = visibleEvents();
      const index = visible.indexOf(selected);
      const following = visible[index + 1];
      if (!following) {
        stopPlayback();
        return;
      }
      selectEvent(following);
    }, interval);
  });
  meaningfulOnly?.addEventListener('change', () => {
    stopPlayback();
    applyEventFilter();
  });
  showState?.addEventListener('change', () => {
    document.querySelectorAll('[data-state-details]').forEach((detail) => {
      detail.hidden = !showState.checked;
    });
  });
  applyEventFilter();

  document.querySelectorAll('[data-open-source]').forEach((button) => {
    button.addEventListener('click', async () => {
      const endpoint = document.body.dataset.sourceEndpoint;
      const token = document.body.dataset.sourceToken;
      const eventId = button.getAttribute('data-open-source');
      if (!endpoint || !token || !eventId) return;
      const original = button.textContent;
      button.textContent = 'Opening…';
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-RuleReplay-Token': token
          },
          body: JSON.stringify({ eventId })
        });
        if (!response.ok) throw new Error('Source open failed');
        button.textContent = 'Opened';
      } catch {
        button.textContent = 'Open failed';
      }
      window.setTimeout(() => { button.textContent = original; }, 1800);
    });
  });

  const projectRows = Array.from(
    document.querySelectorAll('[data-project-finding]')
  );
  const projectSearch = document.querySelector('[data-project-search]');
  const projectFilters = Array.from(
    document.querySelectorAll('[data-project-filter]')
  );
  const applyProjectFilters = () => {
    const query = (projectSearch?.value || '').trim().toLowerCase();
    const selected = Object.fromEntries(
      projectFilters.map((filter) => [
        filter.getAttribute('data-project-filter'),
        filter.value
      ])
    );
    let visible = 0;
    projectRows.forEach((row) => {
      const matches =
        (!query || (row.dataset.search || '').includes(query)) &&
        (!selected.law || row.dataset.law === selected.law) &&
        (!selected.kind || row.dataset.kind === selected.kind) &&
        (!selected.tier || row.dataset.tier === selected.tier) &&
        (!selected.replay || row.dataset.replay === selected.replay);
      row.hidden = !matches;
      if (matches) visible += 1;
    });
    const count = document.querySelector('[data-project-count]');
    if (count) {
      count.textContent =
        String(visible) + ' finding' + (visible === 1 ? '' : 's');
    }
    const empty = document.querySelector('[data-project-empty]');
    if (empty) empty.hidden = visible !== 0;
  };
  projectSearch?.addEventListener('input', applyProjectFilters);
  projectFilters.forEach((filter) =>
    filter.addEventListener('change', applyProjectFilters)
  );
  document.querySelector('[data-project-reset]')?.addEventListener('click', () => {
    if (projectSearch) projectSearch.value = '';
    projectFilters.forEach((filter) => { filter.value = ''; });
    applyProjectFilters();
    projectSearch?.focus();
  });
})();
`;
