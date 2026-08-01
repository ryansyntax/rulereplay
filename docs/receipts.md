# Receipt schema and evolution

RuleReplay receipts are durable replay inputs, not incidental test output. Every
reader validates and migrates a receipt before it can reach replay, the Viewer,
verification, or an agent repair packet.

## Current schema

Receipt schema v4 keeps the reversible canonical JSON and complete accepted
shrink provenance introduced by earlier schemas, then adds structured
explainability evidence. The core runner records facts; presentation packages
decide how those facts look.

The v4 `evidence` object can contain:

- a stable failure identity: law, relation, classification, and semantic paths;
- the transformed world for metamorphic findings;
- source locations and explicitly observed state transitions;
- every post-failure shrink candidate, classified as accepted, no longer
  violating, or failing with a different identity;
- original and minimal domain-neutral complexity measurements;
- a durable run identity, requested/executed case counts, and per-tier
  execution evidence;
- hashable artifact metadata;
- normalised and intentionally omitted parity paths; and
- product-language display labels supplied by world generators.

The runner accepts a shrink only when the same structured failure identity
remains. A differently failing candidate stays in `evidence.shrink.attempts`
for inspection but never appears in the accepted shrink ladder.

Receipt evidence does not contain layout, colours, pixel coordinates, or a
second verdict. A Viewer may derive summaries and labels, but the validated
core result remains authoritative.

## Canonical values

Ordinary JSON values keep their ordinary shape. Values that JSON cannot
represent unambiguously use an escaped `$rulereplay` tag:

- `undefined`, `BigInt`, `NaN`, infinities, and negative zero;
- `Date` (including invalid dates), `RegExp`, `Map`, `Set`, and built-in
  `Error` variants with causes;
- `ArrayBuffer`, typed arrays, and sparse-array holes;
- cycles and shared object references; and
- user objects that already contain a `$rulereplay` property.

`stableStringify` writes this representation and `stableParse` revives it.
Typed views retain byte offsets, lengths, and shared backing-buffer identity.
Map and Set identity is insertion-order-independent even when structurally
equal members are distinguished by aliases elsewhere in the graph.

The codec fails closed when a value cannot be revived without changing its
meaning. This includes callable values, local Symbols, resizable buffers,
unsupported object prototypes, subclasses of supported built-ins, enumerable
accessors or Symbol keys, and enumerable extensions on built-in containers.
Globally registered Symbols remain supported because their registry key is a
durable identity. Redaction renders callable and Symbol diagnostics to safe
strings before receipt persistence.

Malformed tags, unknown future tags, invalid references, and corrupt typed
payloads also fail closed. The minimal world supplied to replay therefore has
the same supported runtime meaning as the world that failed.

## Shrink provenance

The durable accepted-shrink model remains:

```ts
interface ShrinkProvenance {
  source: 'fast-check' | 'single-case' | 'legacy-v1';
  complete: boolean;
  seed: number;
  path: string;
  count: number;
  durationMs: number | null;
  initial: ShrinkStep | null;
  accepted: readonly ShrinkStep[];
  final: ShrinkStep;
}

interface ShrinkStep {
  index: number;
  path: string | null;
  world: unknown;
}
```

For an arbitrary, fast-check verbose failure data provides the initial
contradiction followed by every accepted shrink. RuleReplay retains those worlds
in order and derives each replay-path prefix. `final` is the minimal world used
by replay. A fixed or already-replayed world has one initial/final step and no
accepted shrinks.

`complete: true` means `initial` is present and `accepted.length === count`.
Consumers must not infer missing steps when it is false. In v4,
`evidence.shrink.attempts` complements this accepted path with rejected
candidates and their explicit decisions.

## Evidence bundle integrity

Each newly written finding includes `evidence-manifest.json`. The versioned
manifest binds the receipt fingerprint and SHA-256 digest plus byte length of
`receipt.json`, `world.json`, `observations.json`, and `history.json`.

The Viewer verifies the manifest before enabling evidence-dependent panels. A
missing or modified sidecar is shown as missing or modified; it is never
silently treated as complete. Attached artifacts carry their own recorded
media type and optional SHA-256 digest. The CLI embeds only bounded,
hash-matching files with a safe image or text media type and keeps them inside
the project boundary.

## Replay evidence

Every replay writes private, receipt-hash-bound `replay-result.json` evidence,
including one of four outcomes:

- `reproduced`: the same failure identity occurred;
- `passed-after-repair`: the exact original world and schedule now pass;
- `failed-differently`: replay failed, but not with the original identity; or
- `execution-error`: replay did not reach a comparable law result.

The evidence retains original and current observations, the current history,
recorded/current environment snapshots, and visible environment differences.
That allows the Viewer to compare the original contradiction with the latest
replay without treating a different crash as reproduction or repair.

`replay-success.json` remains readable for compatibility with existing
findings. It is written only for a passing exact replay and cannot represent
the richer reproduced or failed-differently states. A command exit by itself is
never replay evidence.

Both replay files are private and contain no generated credentials. If the
receipt changes, their fingerprint becomes stale and verification reports the
finding as unreplayed.

## Migration policy

`migrateReceipt` is the only receipt-version boundary. `ReceiptStore.read`,
`readReceipt`, CLI replay, Viewer loading, and agent packet generation all pass
through it. The migration is pure and never rewrites a source file
implicitly.

- v4 receipts are revived, structurally validated, and returned unchanged.
- v3 receipts retain canonical values and migrate non-mutatively to v4 with
  explicit unavailable/default evidence rather than invented history.
- v2 receipts migrate through the supported legacy model into v4.
- v1 receipts migrate directly in memory to v4.
- A v1 receipt with a non-zero shrink count cannot recover discarded initial
  and intermediate worlds. Its provenance is marked `source: 'legacy-v1'`,
  `complete: false`, and retains only the final world.
- Values flattened by a legacy JSON receipt cannot be reconstructed.
- Unknown future versions and malformed current receipts fail closed.

Supported legacy fixtures live at
[`receipt-v1.json`](../packages/core/test/fixtures/receipt-v1.json),
[`receipt-v2.json`](../packages/core/test/fixtures/receipt-v2.json), and
[`receipt-v3.json`](../packages/core/test/fixtures/receipt-v3.json). The core
acceptance suite migrates and replays all three.

When adding a future schema version:

1. keep the previous-version type and a real fixture;
2. add a pure, non-mutating migration into the current schema;
3. validate cross-field invariants such as seed, path, shrink count, and
   evidence identity;
4. prove replay from every supported fixture; and
5. continue rejecting unknown versions.

## Confidentiality

Redaction runs before a receipt reaches disk. Because a generated field can be
repeated in observations, failure details, replay evidence, and shrink
snapshots, a rule rooted at `world` is applied to equivalent suffixes
throughout the evidence graph. The first pass collects eligible sensitive
scalar values from configured paths. The second pass structurally replaces
those paths and scrubs exact occurrences from diagnostic strings, including
messages and stacks. Short common values remain path-only to avoid destructive
over-redaction.

Redaction preserves supported container types, cycles, shared references, and
typed-view backing-buffer geometry. It uses property descriptors rather than
invoking getters and applies the same fail-closed object boundary as the
canonical codec.

Receipt bundles are prepared in an owner-private hidden staging directory,
validated, and published through one atomic rename. A visible
`RULEREPLAY-*` directory is therefore complete. Finding and replay-evidence
files are owner-readable only, and replay scripts are executable only by their
owner.
