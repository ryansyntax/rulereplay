# Brief traceability

This document is the completion contract for `brief.txt`. A feature is not
complete merely because a similarly named file exists: a `verified` item must
have an exported implementation, focused automated coverage, documentation, and
an appropriate integration or live test.

Statuses:

- `verified`: implemented and covered by an automated acceptance check.
- `planned`: required work remains.
- `non-code`: positioning, target-user, success-outcome, or other statement
  that cannot itself be implemented; the relevant product surface is still
  documented or instrumented.
- `non-goal`: an explicit boundary the implementation preserves.

The strict traceability check rejects every remaining `planned` item.

## Section coverage

| ID | Brief section | Status | Evidence or remaining acceptance work |
| --- | --- | --- | --- |
| SECTION-01 | Executive summary | verified | Five laws, generated scenarios, tier adapters, shrinking, and receipts |
| SECTION-02 | Product vision | verified | Public API and authoring documentation |
| SECTION-03 | The problem | non-code | Product rationale captured in the root README |
| SECTION-04 | Core product proposition | verified | Core law constructors and runner |
| SECTION-05 | Product principles | verified | Calm five-law API, independent authority isolation, tiered promotion/caches, fail-closed identity, semantic diagnostics, receipts, and optional integrations |
| SECTION-06 | Target users | non-code | Positioning and examples target TypeScript and PHP workflow systems |
| SECTION-07 | The five RuleReplay laws | verified | Five laws plus provider contracts, fencing assertions, and deterministic race replay |
| SECTION-08 | Worlds | verified | Native fast-check support and world convenience generators |
| SECTION-09 | Observations and semantic truth | verified | Canonicalisation and semantic domain diffs |
| SECTION-10 | Execution tiers | verified | Pure, model, PostgreSQL, MySQL, route, worker, and browser adapters |
| SECTION-11 | Performance and speed | verified | Granular caches, shrink-first promotion, PostgreSQL templates, bounded pools, MySQL lifecycle budgets, and structured metrics |
| SECTION-12 | Failure receipts | verified | Canonical v4 receipts retain structured failure, shrink, source, state, tier, artifact, and display evidence; strict validation migrates and replays v1/v2/v3 fixtures |
| SECTION-13 | LLM and coding-agent support | verified | Redacted repair packets, ranked symbols, inferred transaction maps, scoped verification, and mandatory finding-level mutation assurance |
| SECTION-14 | Package architecture | verified | Thirteen optional workspace packages, including independent PostgreSQL and MySQL boundaries plus receipt-backed view-model and viewer packages, and the Composer SDK are built and tested |
| SECTION-15 | Configuration | verified | Validated, deeply frozen defaults and extension configuration |
| SECTION-16 | CLI experience | verified | Configured promotion plans, single-tier overrides, versioned text/JSON reports, critical coverage, and receipt-bound replay verification |
| SECTION-17 | Stability and robustness | verified | Strict receipt migration, redaction, PostgreSQL and MySQL cleanup, and deterministic race replay |
| SECTION-18 | Flexibility | verified | Custom generators, transforms, relations, tiers, and authorities |
| SECTION-19 | XState relationship | verified | Optional bounded paths, model/runtime parity, and coverage |
| SECTION-20 | Public positioning | non-code | Root README uses the brief’s product language |
| SECTION-21 | Competitive position | non-code | Integration documentation preserves complementary positioning |
| SECTION-22 | Product roadmap | verified | Core phases plus the interactive finding viewer, repair verification, CI/IDE attachments, and project navigation are represented by thirteen npm packages, the PHP SDK, external consumers, compatibility CI, and provenance releases |
| SECTION-23 | Success metrics | verified | Structured weighted run metrics plus deterministic pure, cache, shrink, promotion, live PostgreSQL, and live MySQL benchmarks with documented CI guardrails |
| SECTION-24 | Non-goals | non-goal | Documentation does not claim formal proof or inferred product intent |
| SECTION-25 | Example complete suite | verified | Runnable supplier-assurance suite exercises all five law kinds |
| SECTION-26 | Final product statement | non-code | Captured in README and architecture documentation |

## Verified capability groups

| ID | Capability | Status | Automated evidence |
| --- | --- | --- | --- |
| LAW-01 | `invariant`, `metamorph`, `parity`, `atomic`, and `race` | verified | `packages/core/test/core.test.ts` |
| LAW-02 | `agree`, `unchanged`, `allOrNothing`, `oneWinner`, `never`, and `subsetOf` | verified | Core relation tests and example suite |
| LAW-03 | Named composable transformations in receipts | verified | Core transformation failure test |
| LAW-04 | Independently named and isolated parity authorities | verified | Authority-name and isolation tests |
| WORLD-01 | Native fast-check arbitraries and product-shaped helpers | verified | Core generation tests |
| WORLD-02 | Risk-weighted worlds and generated histories | verified | Core world helpers |
| OBS-01 | Canonical sorting, omission, date handling, and normalisation | verified | Core canonicalisation tests |
| OBS-02 | Authority-oriented semantic diffs | verified | Core diagnostics tests |
| TIER-01 | Explicit authoritative tier adapters; no pure relabelling | verified | Core rejects authoritative tiers without execution; MySQL, Next.js, XState, and Playwright suites require adapter-owned boundary evidence |
| TIER-02 | Bounded XState v5 model execution and runtime mapping | verified | XState unit suite |
| TIER-03 | Disposable migrated PostgreSQL execution | verified | PostgreSQL unit and live suites |
| TIER-04 | Next.js App Router and server-action authorities | verified | Next integration suite |
| TIER-05 | Worker authorities | verified | Core authority implementation |
| TIER-06 | Isolated Playwright pages, artifacts, fixtures, and replay | verified | Playwright unit and live suites |
| TIER-07 | Disposable migrated MySQL execution with InnoDB proof | verified | MySQL unit and live suites |
| PERF-01 | Cheap generation and minimal-counterexample tier promotion | verified | Core promotion test |
| PERF-02 | Explicit behavior/config/schema/migration/version-aware pure-run cache keys | verified | Core and self-assurance cache soundness tests |
| PERF-05 | Migrated PostgreSQL template cloning | verified | PostgreSQL live suite |
| PERF-06 | Configured pure/PostgreSQL/browser concurrency | verified | Runner and adapter concurrency tests |
| PERF-08 | Isolated MySQL database readiness | verified | Warmed live MySQL lifecycle benchmark and guardrail |
| RECEIPT-01 | Human and machine findings with deterministic replay | verified | Core receipt/replay-result and CLI replay tests cover reproduced, repaired, differently failed, and execution-error evidence |
| RECEIPT-02 | Private complete finding directory and default redaction | verified | Core receipt tests |
| AGENT-01 | Ranked symbols, transaction maps, repair context, and constraints | verified | Agent repair-packet suite |
| AGENT-02 | Repository-scoped, shell-free, bounded patch verification | verified | Agent verification suite |
| PG-01 | Safe database names, URLs, teardown, discovery, and cleanup | verified | PostgreSQL unit and live suites |
| PG-02 | Migration manifests and stale-schema refusal | verified | PostgreSQL migration tests |
| PG-03 | Transactions, failpoint probes, advisory locks, and Prisma adapters | verified | PostgreSQL helper tests |
| MYSQL-01 | Safe database names, URLs, teardown, discovery, and cleanup | verified | MySQL lifecycle unit and live suites |
| MYSQL-02 | Exact migration manifests and authoritative live-schema refusal | verified | MySQL migration unit and live suites |
| MYSQL-03 | InnoDB atomic rollback, post-commit classification, advisory locks, and live races | verified | MySQL helper, atomicity, and race tests |
| MYSQL-04 | Private bounded failed-database inspection | verified | MySQL inspection manifest, permissions, credential exclusion, and read-only metadata tests |
| XSTATE-01 | State, transition, guard, and action coverage | verified | XState coverage tests |
| BROWSER-01 | Visible-state observations and generated-world fixtures | verified | Playwright suites |
| CLI-01 | Run, list, inspect, replay, docs, verify, investigate, clean, version | verified | CLI suite and built CLI smoke |
| PACKAGE-01 | ESM, declarations, READMEs, licenses, public tarballs, and Composer metadata | verified | Workspace build, npm pack audit, and PHP verification |
| PHP-01 | Native PHP laws and worker bridge | verified | Protocol, SDK, bridge, CLI, and URL-shortener suites cover all five laws, shrinking, replay, probes, races, timeouts, and cleanup |
| ASSURANCE-01 | Six core workflows tested through all five assurance methods | verified | `config/core-assurance.json` binds 30 cells to exact test declarations, boundaries, replay evidence, and six integration adapters |

## Required acceptance queue

These are the remaining items. They are intentionally specific enough to turn
into automated acceptance tests.

| ID | Required capability | Status | Acceptance condition |
| --- | --- | --- | --- |
| RECEIPT-03 | Detailed shrink provenance | verified | Receipt retains initial failure, every attempted candidate and decision, every identity-preserving accepted step, final counterexample, count, seed, path, timing, and complexity |
| RECEIPT-04 | Version migration | verified | Supported v1, v2, and v3 schemas migrate to validated v4; malformed and unknown future versions fail closed |
| RELIABILITY-01 | Provider-boundary contracts | verified | First-class accepted/rejected/unknown outcomes prove persistence, retry, terminal-call, attempt, and deterministic delivery-identity semantics |
| RELIABILITY-02 | Fencing-token assertions | verified | Ordered durable claims and mutations prove that a stale claimant cannot write after a newer fencing token wins |
| RELIABILITY-03 | Deterministic race scheduling | verified | Named barrier schedule, releases, and normalized contender outcomes persist; receipt replay restores the exact schedule |
| PERF-03 | Granular deterministic caches | verified | Generated worlds, observations, schema metadata, migration/template state, and known successes use typed versioned namespaces with full-scope invalidation |
| PERF-04 | Reusable promotion and worker-pool orchestration | verified | Immutable multi-law/multi-tier plans enforce all promotion policies, minimal replay, deterministic ordering, and bounded per-tier pools |
| PERF-07 | Metrics | verified | Every result and weighted aggregate exposes throughput, cache hit rate, shrink time, setup/execution/teardown, and tier duration |
| PG-04 | Automatic authoritative migration proof | verified | PostgreSQL tier derives repository byte checksums and completed/non-rolled-back database state before seeding, with live proof and no application verifier |
| PG-05 | Post-failure inspection and template management | verified | Private fail-closed retention manifests plus read-only inspection; live managed-template reuse with proof invalidation, leases, expiry, cache coherence, and bounded ownership |
| MYSQL-05 | Production compatibility boundary | verified | Runtime server attestation rejects MariaDB and unsupported release lines; MySQL 8.0 and 8.4 LTS run the isolated migration, InnoDB atomicity, concurrency, and cleanup live suites |
| CLI-02 | Multi-tier CLI execution and product summary | verified | Default run executes the configured core promotion plan and one versioned report drives unique laws, tier totals, wall duration, cache rate, and findings in text/JSON |
| CLI-03 | Coverage and replay-state verification | verified | Critical mappings fail closed; only private receipt-hash-matched passing replay evidence satisfies the full finding-directory audit |
| VIEWER-01 | Receipt-backed finding viewer | verified | View-model and viewer suites cover all five evidence-backed law views, deterministic summaries, minimal proofs, shrink decisions, execution tiers, artifacts, redaction, and raw evidence |
| VIEWER-02 | Interactive investigation | verified | Viewer and live-browser suites cover keyboard timeline selection, playback controls, meaningful-event filtering, explicit state categories, responsive layout, themes, and guarded source locations |
| VIEWER-03 | Repair verification | verified | Core replay-state, view-model, and CLI suites bind latest observations and environment differences to the receipt hash and distinguish reproduced, passed-after-repair, failed-differently, and execution-error outcomes |
| VIEWER-04 | Project navigation and reports | verified | Project view-model and CLI/viewer suites cover search/filter values, recurring structured failures, law history, malformed finding disclosure, local routes, and complete static report directories |
| VIEWER-05 | CI and IDE integration | verified | CLI tests cover escaped source-aware GitHub Actions annotations; Vitest tests cover machine receipt and self-contained HTML Viewer attachments with opt-out |
| VIEWER-06 | Viewer security and accessibility | verified | CLI/viewer and live-browser suites cover loopback binding, strict CSP, no external resources or inline styles, XSS escaping, bounded hash-checked artifacts, private exports, semantic alternatives, keyboard focus, and mobile overflow |
| AGENT-03 | Mutation assurance | verified | Finding-scoped repair acceptance requires a baseline-green affected law to kill an exact repository-scoped mutation with law-specific evidence, byte/mode restoration, and passing final commands |
| COMPAT-01 | External consumer fixtures | verified | Eight strict isolated projects install, resolve, and execute consumers while all thirteen package tarballs receive publication audits |
| COMPAT-02 | Compatibility matrix | verified | One validated contract drives minimum, bridge, and current Node/TypeScript/Vitest/XState/Playwright consumers, PHP 8.2–8.5, live PostgreSQL 15–18, and live MySQL 8.0/8.4 CI |
| RELEASE-01 | Release automation | verified | Fixed Changesets group, dynamic runtime versions, clean audit, dependency-order tarballs, byte revalidation, registry preflight, OIDC guard, provenance publish, and dry-run evidence |
| BENCH-01 | Performance benchmarks | verified | Warmed multi-sample pure, cache, shrink, promotion, PostgreSQL template-clone, and MySQL isolated-schema benchmarks emit atomic reports and enforce broad documented CI guardrails |

## Completion rule

Literal brief completion requires:

1. every acceptance-queue row to become `verified`;
2. every section row to be `verified`, `non-code`, or `non-goal`;
3. the strict traceability check to pass in the root verification command;
4. all package, external-consumer, live PostgreSQL, live MySQL, and live browser
   gates to pass from clean installation state.
