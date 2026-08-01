# Architecture

RuleReplay is split into a framework-independent execution kernel and optional
integration packages. Dependencies point inward: integrations depend on
`@rulereplay/core`; the core never imports an integration.

```text
                             @rulereplay/vitest
                                   │
@rulereplay/next ───────────┐         │         ┌────── @rulereplay/postgres
@rulereplay/xstate ─────────┼──► @rulereplay/core ◄────── @rulereplay/mysql
@rulereplay/agent ──────────┘         ▲         ├────── @rulereplay/playwright
                                      │         └────── @rulereplay/cli
                                      │                    │ optional discovery
rulereplay/rulereplay ⇄ @rulereplay/protocol ⇄ @rulereplay/php ┘

@rulereplay/core → @rulereplay/view-model → @rulereplay/viewer → @rulereplay/cli
```

`@rulereplay/protocol` contains data contracts only and does not import Core.
`@rulereplay/php` adapts remote manifests back into ordinary Core laws. The
Composer SDK implements that protocol but never reimplements generation,
shrinking, receipts, caching, or replay.

The visual investigation path is similarly one-way. `@rulereplay/view-model`
turns a validated Core receipt into presentation-only facts, differences, and
explicit missing-evidence states. `@rulereplay/viewer` renders that model but
cannot change the verdict. The CLI owns filesystem loading, loopback server
lifecycle, browser opening, and static report writes.

## Core boundaries

The core is organized around a small number of responsibilities:

- `laws.ts` validates and registers the five public law definitions.
- `runner.ts` owns generation, shrinking, isolated case execution, tier
  promotion, caching, replay, and receipt creation.
- `cache-namespaces.ts` separates generated worlds, observations, schema,
  migration, template, and known-success state behind versioned envelopes.
- `canonical.ts` owns the reversible typed JSON codec; `runtime-values.ts`
  defines the shared fail-closed value boundary used by both that codec and
  redaction; `hash.ts` is the small SHA-256 identity facade over the canonical
  representation.
- `promotion.ts` defines immutable multi-tier plans; the runner executes them
  in bounded tier stages and reuses the same engine for one-law promotion.
- `metrics.ts` defines per-law lifecycle measurements and weighted run/tier
  aggregation without conflating concurrent work time with wall time.
- `replay-state.ts` records monotonic, receipt-hash-bound evidence only after a
  finding replays successfully.
- `relations.ts` contains reusable behavioural assertions.
- `worlds.ts`, `transforms.ts`, and `observations.ts` keep authoring code in
  product language.
- `probe.ts` provides no-op production probes, injected failpoints, recordings,
  and deterministic barriers.
- `race-schedule.ts` coordinates named contender checkpoints and restores
  receipt-recorded interleavings during replay.
- `shrink.ts`, `receipt-schema.ts`, `receipts.ts`, `redaction.ts`, and
  `diff.ts` turn failures into validated, evolvable, safe evidence.
- `tiers.ts` defines the narrow adapter boundary used by every integration.

Worlds are plain product data. External resources belong to tier-owned async
contexts, not to generated worlds. This keeps worlds cloneable, shrinkable,
redactable, and replayable.

## Execution lifecycle

```text
Select law
  → resolve tier and run count
  → derive deterministic cache key
  → tier setup
  → generate or materialize world
  → execute one isolated law case
  → assert relation
  → shrink on failure
  → tier teardown
  → redact and persist receipt
```

Parity authorities receive independent world clones. Race contenders
intentionally share one world. Atomic attempts receive fresh worlds or use an
explicit reset hook. These ownership rules are part of the semantics, not an
implementation detail.

## Tier contract

A tier may:

- set up shared infrastructure;
- wrap one law-case execution;
- bind a generated world to external state;
- tear infrastructure down;
- contribute environment metadata to failure receipts.

If setup acquires state and then fails, teardown still runs. When setup and
cleanup both fail—or when a semantic contradiction and cleanup both fail—the
runner surfaces an `AggregateError` containing both causes instead of masking
the earlier failure.

An authoritative tier is never synthesized from a name. Core rejects
`authoritative: true` unless the tier supplies an execution boundary. The CLI
and Vitest integration require explicit PostgreSQL, MySQL, route, worker,
browser, and custom adapters so a pure run cannot be mislabeled as realistic
proof.

The built-in model, route, and browser tiers go further: their execution
contexts count adapter-owned boundary calls. A case fails closed unless it
actually executes an XState path, a Next.js route or server action, or a
Playwright browser authority respectively. If the law also fails, both the
semantic failure and the missing-boundary configuration error are retained in
an `AggregateError`. Receipt metadata records the boundary counts.

A custom authoritative tier remains responsible for making its `execute`
function a real product boundary. Naming an identity function `execute` is not
evidence; custom integrations should apply the same fail-closed attestation
pattern.

## Integration ownership

### PostgreSQL

The PostgreSQL tier owns disposable database creation, migration, seeding,
verification, and teardown. Database names and SQL identifiers are validated
before interpolation. Managed templates use serialized leases, integrity-
checked manifests, proof-input invalidation, expiry, and bounded ownership.
Failed databases are retained only after a private credential-free inspection
manifest is durable. Cleanup remains explicitly prefix-scoped.

### MySQL

The MySQL tier owns safely named disposable database creation, server
family/release attestation, production migration execution, exact
migration-checksum proof, InnoDB proof, seeding, observation, retained-failure
inspection, and teardown. Its authoritative context counts real database
accesses and refuses a run that only carries the `mysql` label. Transaction
helpers distinguish pre-commit rollback from post-commit failure, and named
advisory locks remain connection-scoped.

MySQL is a separate adapter rather than a shared SQL lowest common
denominator. That keeps MySQL migration state, storage-engine evidence,
locking, and error semantics explicit without weakening PostgreSQL proof.

### XState

The XState package generates truly bounded v5 paths without running external
actions. Actor execution then records the selected transitions, guards, and
actions. Runtime event mappings fail closed when an event has no implementation.

### Playwright

The Playwright tier owns the browser context for a generated case. Each browser
authority owns a separate page. Screenshots are buffered until the law outcome
is known, so the default on-failure policy does not write artifacts for passing
runs and parity failures retain the state that was actually compared.

### Agent

The agent package treats a receipt as the authority. It ranks source symbols
from stack and semantic evidence, marks static transaction maps as inferred,
redacts snippets, and gives repair agents a bounded scope and explicit
acceptance criteria. Finding-scoped repair verification is accepted only after
an affected law passes cleanly, kills an exact scoped mutation with
law-specific evidence, restores the original bytes, and passes final commands.

### Viewer

Core remains the only authority for receipt migration, evidence integrity,
failure identity, and the recorded verdict. Receipt v4 records
presentation-independent facts for explainability: transformed worlds,
checkpoint/source metadata, observed state transitions, all shrink decisions,
complexity, execution tiers, artifacts, and semantic comparison scope.

The view-model converts validated receipts plus receipt-bound replay evidence
into stable finding and project models. It may derive deterministic display
summaries, semantic field differences, recurring-failure groups, and generic
complexity counts, but marks them as presentation facts and never re-runs the
relation. A missing fact remains missing.

The renderer emits self-contained finding and project documents with no
third-party resources. Finding pages provide the five law-specific views,
keyboard-operable race playback, state inspection, shrink history, integrity,
and original-versus-current repair comparison. Project pages provide
filtering, recurring structured failures, and per-law history.

The CLI owns filesystem and process capabilities. It verifies sidecar and
artifact hashes, serves only on `127.0.0.1`, applies a hash-based Content
Security Policy and defensive response headers, and exposes no raw-file
route. The optional source-open endpoint accepts only a recorded event, a
same-origin loopback request, a per-server token, and a repository-contained
path before spawning an editor without a shell. Static exports use the same
renderer, remove source capabilities, disable network connections, and remain
usable after the CLI exits.

Replay writes a receipt-bound result for reproduced, passed-after-repair,
failed-differently, or execution-error outcomes. The Viewer compares the
original and current observations and environment without counting an
unrelated failure as reproduction or repair. The Vitest integration attaches
the same static finding report on failure, while CLI runs can emit
source-aware GitHub Actions annotations.

### PHP

The CLI owns one bounded pool of persistent PHP workers. A strict NDJSON
protocol carries manifests, callback invocations, probe events, race
checkpoints, and portable values. Normal callbacks from one case use stable
worker affinity; concurrent race contenders receive separate slots.

The PHP project is loaded once per worker. This supports framework containers
and expensive bootstraps while keeping generated worlds in Core. Startup and
callback deadlines are distinct, protocol lines are bounded, stdout is
reserved, and worker exit or malformed data fails closed. The CLI closes the
pool in a `finally` boundary after every command.

## Executable assurance contract

`config/core-assurance.json` names the six core product workflows and maps
each one across invariant, metamorphic, parity, atomicity, and race evidence.
Every cell identifies an exact test, exercised boundary, and replay mechanism.
`npm run verify:trace` validates the 30 cells against real test declarations
and requires evidence from the MySQL, Next.js, PHP, Playwright, PostgreSQL, and
XState adapters. The ordinary test gate runs those declarations; live MySQL,
PostgreSQL, and browser cases still require their documented environment
variables.

See [Core workflow assurance](core-assurance.md).

## Safety properties

- Receipt directories and files are private by default.
- Replay-success markers are versioned, credential-free, and valid only for
  the exact current receipt fingerprint.
- Concurrent findings allocate IDs atomically.
- Common secrets are redacted before persistence.
- Destructive database cleanup validates exact names and prefixes, applies a
  conservative age threshold, and safely recovers abandoned templates.
- Retained-database and managed-template manifests are private, versioned,
  credential-free, integrity-checked, and bounded by explicit expiry.
- Automatic PostgreSQL and MySQL migration proof hashes exact repository file
  bytes, reads only completed/non-rolled-back database records, and runs before
  seeding.
- MySQL atomicity proof refuses missing or non-InnoDB tables before law code.
- Verification commands use argument arrays with `shell: false`.
- Agent source reads and report writes cannot escape the repository.
- Mutation targets are repository-scoped, locked, bounded, restored
  byte-for-byte after command failures/timeouts, and reported only by hashes.
- Timed-out verification process groups receive bounded forced termination.
- Timeout barriers reject waiters instead of silently continuing.
- Configuration and law metadata are frozen after validation.
- PHP messages are versioned, size-bounded, schema-checked, and restricted to
  portable values; callbacks cannot corrupt the channel with stdout.
- PHP worker pools use bounded counts, deterministic case affinity, explicit
  race slots, separate startup/request timeouts, and idempotent cleanup.

## Extension points

Custom behavior should enter through one of four narrow interfaces:

- `authority()` for another representation of business truth;
- `relation()` for another semantic comparison;
- `transform()` for a named meaning-preserving change;
- `defineTier()` for another execution boundary.

New law primitives should be reserved for guarantees that cannot be expressed
as invariant, metamorph, parity, atomic, or race.
