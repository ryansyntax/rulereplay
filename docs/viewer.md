# RuleReplay Viewer

RuleReplay Viewer turns validated local evidence into an inspectable proof of a
behavioural contradiction. It never reruns a relation or invents missing
history: Core owns the verdict, and the Viewer explains the recorded result.
The complete delivery map is in
[Viewer brief traceability](viewer-brief-traceability.md).

## Open findings

Open one finding:

```bash
npx rulereplay open RULEREPLAY-0042
npx rulereplay open .rulereplay/findings/RULEREPLAY-0042
npx rulereplay open ./receipt.json --no-browser --port 4173
```

Open the project investigation index by omitting the target:

```bash
npx rulereplay open
```

The project view lists every loadable finding and supports local search plus
law, type, tier, and replay-state filters. It also shows recurring structured
failure identities, durable invocation summaries, per-law history, current
replay totals, integrity warnings, and malformed findings that could not be
loaded. Findings are grouped into runs only when the receipt records the same
run identity; timestamps are never used to guess.

Replay the exact receipt first and open its updated comparison:

```bash
npx rulereplay replay RULEREPLAY-0042 --open
npx rulereplay replay RULEREPLAY-0042 --open --no-browser --port 4173
```

All local forms validate and migrate the receipt through `@rulereplay/core`,
verify the evidence bundle and artifacts, load the latest receipt-bound replay
result, and serve generated HTML on `127.0.0.1`. Stop the server with `Ctrl+C`.

## Export static reports

Create one self-contained HTML report:

```bash
npx rulereplay report RULEREPLAY-0042 \
  --output artifacts/RULEREPLAY-0042.html
```

Create a complete navigable project report:

```bash
npx rulereplay report --output .rulereplay/report
```

The project export writes `index.html` plus one self-contained file under
`findings/` for every valid finding. Reports embed their CSS, interaction code,
validated JSON, and bounded artifacts. They need no server, make no external
requests, retain print styles, and remain usable after RuleReplay exits.

## Finding narrative

Every finding uses one shared shell:

- recorded rule, broken verdict, tier, time, redaction, integrity, and replay
  state;
- deterministic “what broke” language generated from structured evidence;
- a specialised invariant, metamorph, parity, atomic, or race view;
- the minimal generated world and copyable Markdown proof;
- accepted shrink steps, rejected candidates, original/minimal complexity, and
  removed values;
- execution-tier and promotion evidence without implying an unrecorded tier;
- original-versus-current repair verification; and
- raw validated evidence, source locations, artifacts, and replay command.

Recorded, derived, missing, redacted, and incompatible facts remain visibly
different. A v3 receipt, for example, has no structured failure identity or
transformed-world evidence. Migration marks that information unavailable
instead of reconstructing a likely answer.

## Law views

- **Invariant** findings show the observed counterexample beside the required
  boundary and semantic path.
- **Metamorph** findings show original world, ordered transformation, changed
  world, before/after observations, and exact semantic differences.
- **Parity** findings retain product-language authority names, group equal
  canonical observations, and separately disclose normalised and intentionally
  omitted paths.
- **Atomic** findings show initial, successful, and failpoint effect states,
  probe order, and provider outcomes. Accepted, rejected, and ambiguous remain
  distinct.
- **Race** findings use a chronological, keyboard-operable swim-lane list. The
  recorded schedule, checkpoints, application events, and contradiction remain
  understandable without animation.

Large race histories are grouped deterministically. The page reports total,
hidden incidental, and truncated event counts, shows meaningful events by
default, and lets the developer opt into the full retained history.

## Timeline interaction

Race findings include previous, next, play/pause, and reset controls. Timeline
buttons support Arrow Up, Arrow Down, Home, and End. Playback respects reduced
motion and is optional; the ordered list is the complete non-animated
alternative.

Selecting an event displays only recorded state:

- changed fields;
- unchanged but relevant recorded fields; and
- state that was not observed.

When a receipt records an event source location, the local Viewer can open it
with the configured editor:

```bash
RULEREPLAY_EDITOR=code npx rulereplay open RULEREPLAY-0042
npx rulereplay open RULEREPLAY-0042 --editor code
```

Static reports omit the source action. The local endpoint accepts only a
receipt-recorded event id, a same-origin loopback request, an unguessable
per-server token, bounded JSON, and a source path inside the project. Editors
are spawned with argument arrays and `shell: false`.

## Shrinking

The default ladder contains accepted reductions only. For v4 receipts the
Viewer also exposes every attempted candidate under **Show all shrink
attempts**, classified as:

- accepted because the same structured violation remained;
- no violation; or
- a different failure identity.

Original and minimal complexity includes generic measures such as serialized
bytes, object nodes, collection items, actions, contenders, events, and
transformations. Registered generator display metadata adds domain names such
as documents or suppliers without changing law semantics.

## Replay and repair verification

`replay-result.json` drives four factual states:

- **Reproduced** — the exact receipt world/schedule produced the same failure
  identity.
- **Passed on replay** — the original counterexample no longer violates the
  law.
- **Failed differently** — replay failed with another identity; this is neither
  reproduction nor repair proof.
- **Execution error** — replay did not reach a comparable law result.

The repair panel compares original and current observations and shows recorded
versus current environment differences. Receipt hash, law, tier, seed, and path
must match before replay evidence is trusted. Legacy `replay-success.json`
remains supported as passing-replay evidence.

## Integrity language

Integrity labels have deliberately narrow meanings:

- **Receipt verified** means the current receipt and manifest-backed sidecars
  match their recorded identities.
- **Bundle consistent** means the associated files match the validated receipt;
  it does not attest who created the receipt.
- **Origin not attested** means the receipt is internally valid but lacks an
  independent matching replay result.
- **Receipt integrity failed** means a sidecar, manifest, artifact, or
  receipt-bound replay fingerprint no longer matches.
- **Evidence incomplete** means expected associated evidence is missing or
  invalid.

The page always shows receipt schema/version, receipt hash, migration state,
RuleReplay/runtime versions, environment differences, and redacted field count
when available.

## CI, Vitest, and IDE use

RuleReplay emits GitHub Actions error annotations automatically when
`GITHUB_ACTIONS=true`, or explicitly with:

```bash
npx rulereplay run --github-annotations
```

Annotations use a recorded repository source location when one exists and
otherwise remain finding-level. Control characters are escaped before output.

`@rulereplay/vitest` attaches both the machine-readable receipt and a
self-contained `text/html` Viewer report to a failed law. Set
`attachHtmlReport: false` only when an integration cannot retain HTML
attachments. Law names and attachment types remain visible to IDEs and CI
reporters.

Browser adapters record artifact media type and SHA-256 digest. The CLI embeds
only bounded, hash-matching image or text artifacts; missing, modified,
unsupported, or out-of-project artifacts stay explicit.

## Security and sharing

- Local servers bind only to `127.0.0.1`; port `0` requests any free loopback
  port.
- No receipt data is transmitted externally.
- No external script, font, image, analytics, or stylesheet is loaded.
- Receipt-derived strings are escaped; arbitrary receipt HTML is never
  rendered.
- Server responses use a hash-based Content Security Policy, anti-framing,
  MIME-sniffing, cross-origin, referrer, and permissions controls.
- Static report CSP disables network connections.
- Artifact reads are project-scoped, media-type restricted, hash checked, and
  size bounded.
- Static report files use private permissions.

Reports can still contain sensitive application evidence. Review the visible
redacted paths and raw evidence before attaching a report to a pull request or
incident.

## Accessibility and display

The Viewer uses semantic tables and ordered lists, visible focus states,
screen-reader alternatives, colour-independent labels, reduced-motion
support, 200% zoom-friendly responsive layouts, and persisted light/dark
themes. The default desktop page keeps the proof summary near the top while
large JSON and full histories use progressive disclosure. Raw JSON is embedded
for offline use but is materialised into the visible DOM only when its evidence
section is expanded.

The live browser acceptance test is enabled with:

```bash
RULEREPLAY_LIVE_BROWSER=1 npm test
```

Set `RULEREPLAY_BROWSER_EXECUTABLE` when the test should use a specific local
Chromium executable. The default live gate covers Chromium, Firefox, and
WebKit; a local run can narrow it with
`RULEREPLAY_VIEWER_BROWSERS=chromium`.

## Package boundary

```text
validated @rulereplay/core receipt and replay evidence
  → @rulereplay/view-model finding/project models
  → @rulereplay/viewer deterministic HTML
  → @rulereplay/cli filesystem, loopback server, browser, and editor lifecycle
```

`@rulereplay/view-model` does not read files, start servers, or decide whether a
law failed. `@rulereplay/viewer` does not import Core or application code.
Browser and filesystem concerns therefore stay out of the execution kernel.
