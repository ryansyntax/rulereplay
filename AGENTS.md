# AGENTS.md — RuleReplay

RuleReplay is a TypeScript assurance framework: five law primitives (`invariant`,
`metamorph`, `parity`, `atomic`, `race`) that express system-wide behavioural
guarantees, executed against generated worlds through progressively more
realistic tiers (pure → XState model → PostgreSQL or MySQL → Next.js route →
worker → browser), with shrinking, deterministic replay, and repair-ready failure
receipts.

`brief.txt` at the repo root is the product specification and the source of
truth for intent. `docs/` explains how each subsystem actually works. Read
`docs/architecture.md` before touching `packages/core`.

---

## Non-negotiables

These are enforced by CI (`npm run verify`) and by review. Violating them is
the most common way for a change to be rejected.

1. **Dependency direction is inward.** Integrations depend on `@rulereplay/core`;
   core never imports an integration. `@rulereplay/protocol` is data contracts
   only and imports nothing from core. `@rulereplay/php` adapts remote manifests
   back into ordinary core laws. Never add Next.js, PostgreSQL, MySQL, XState,
   Playwright, or Prisma imports to `packages/core`.

2. **The public API stays tiny and calm.** Five laws, a small set of relations
   (`agree`, `unchanged`, `allOrNothing`, `oneWinner`, `never`, `subsetOf`).
   Do not add a new primitive or public export unless it represents a
   genuinely distinct kind of behavioural guarantee. Prefer extending
   configuration on an existing law over widening the vocabulary.

3. **Ambiguity fails closed.** When identity, mapping, or tier resolution is
   ambiguous, throw a typed error with a product-language message — never
   silently pick a plausible default. An authoritative tier is never
   synthesized from a name; explicit adapters are required so a pure run can
   never be mislabeled as realistic proof.

4. **Determinism is load-bearing.** Anything that affects a run must be
   captured (seed, path, shrink history, schema hash, migration hash,
   package version) so receipts replay across versions. No unseeded
   randomness, no wall-clock dependence in law execution, no iteration-order
   dependence in observations (sort before comparing).

5. **Receipts never leak secrets.** Redaction is on by default. Anything
   persisted to `.rulereplay/` or receipt fixtures must go through the
   redaction boundary. The receipt schema is versioned — a format change
   requires a schema version bump and a migration path (see
   `packages/core/src/receipt-schema.ts` and `docs/receipts.md`).

6. **The brief traceability contract must stay green.**
   `docs/brief-traceability.md` maps every brief section and capability to
   evidence. `npm run verify:trace` runs strict and rejects any `planned`
   item. A feature is complete only when it has an exported implementation,
   focused tests, documentation, and an integration or live test. If your
   change adds or alters a capability, update the traceability table in the
   same change.

7. **Every package-facing change needs a changeset** (`npm run changeset`).
   All `@rulereplay/*` packages version as one fixed group; write a user-facing
   summary and pick the correct semantic bump.

---

## Repository map

```text
brief.txt                  Product specification (source of truth for intent)
packages/                  npm workspaces — the product
  core/                    Laws, runner, worlds, shrinking, receipts, tiers,
                           caching, replay, redaction. Zero integration deps.
  protocol/                Data contracts only (shared with the PHP SDK)
  vitest/                  Law registration + reporter for Vitest
  cli/                     `rulereplay run|list|replay|inspect|verify|investigate`
  next/                    App Router route tier
  postgres/                Disposable DBs, migration proof, templates, probes
  mysql/                   Disposable DBs, migration proof, InnoDB, locks
  xstate/                  Bounded v5 path generation, model/runtime parity
  playwright/              Browser authorities and observations
  agent/                   Repair packets, symbol ranking, transaction maps
  php/                     Adapts PHP-side manifests into core laws
bindings/php/              Composer SDK (`rulereplay/rulereplay`) — PHPUnit,
                           PHPStan, php-cs-fixer; implements the protocol but
                           never reimplements generation/shrinking/receipts
examples/
  supplier-assurance/      Runnable suite exercising all five law kinds
                           (typechecked as part of `npm run typecheck`)
  php-url-shortener/       PHP SDK example
docs/                      Subsystem documentation + the traceability contract
scripts/                   Release, benchmark, and verification scripts (.mjs)
config/                    benchmarks.json, compatibility.json (CI guardrails)
fixtures/                  Cross-package test fixtures
website/                   Marketing/docs site — SEPARATE app, own toolchain
.local/                    Generated artifacts (benchmarks, release staging,
                           self-assurance output). Never hand-edit; safe to
                           regenerate.
```

The workspace root is `packages/*` only. `website/` and `bindings/php/` have
their own lockfiles and toolchains and are not part of the npm workspace.

---

## Commands

Node >= 20.11. Run everything from the repo root.

### Everyday loop

```bash
npm test                   # vitest run (all package tests) + PHP SDK suite
npm run test:watch         # vitest watch
npx vitest run packages/core/test/core.test.ts       # one file
npx vitest run -t 'shrinks'                          # by test name
npm run typecheck          # tsc -b + example suite typecheck
npm run build              # tsc -b (composite project references) + postbuild
```

Vitest aliases `@rulereplay/*` to each package's `src/index.ts`
(`vitest.config.ts`), so **tests run against source — you do not need to
build before testing**. You do need `npm run build` before anything that
consumes `dist/`: benchmarks, `test:consumers`, release scripts.

### Live tiers (opt-in via environment)

Live tests skip themselves when the environment is absent, so a green local
run does not prove the live tiers pass. CI runs them all.

```bash
# PostgreSQL live suite (packages/postgres/test/live.test.ts)
export RULEREPLAY_TEST_DATABASE_URL=postgresql://postgres:rulereplay@127.0.0.1:5432/postgres

# MySQL live suite (packages/mysql/test/live.test.ts)
export RULEREPLAY_TEST_MYSQL_URL=mysql://root:rulereplay@127.0.0.1:3306/mysql

# Browser live suite (packages/playwright/test/live.test.ts)
export RULEREPLAY_LIVE_BROWSER=1
npx playwright install chromium   # once
```

`npm run test:php` requires PHP 8.2 and Composer v2 on PATH.

### The full gate

```bash
npm run verify
```

runs, in order: `typecheck` → `test` (unit + PHP) → `build` →
`verify:compatibility` → `verify:release` (npm + Composer release audits) →
`verify:trace` (strict brief traceability). CI additionally runs
`npm run test:consumers` (isolated tarball consumers against built packages)
and `npm run benchmark:ci` (enforced budgets from `config/benchmarks.json`,
requires live PostgreSQL and MySQL).

**A change is done when `npm run verify` passes with the live env vars set.**
If you cannot run a live tier locally, say so explicitly — do not report it
as passing.

---

## Code conventions

- **ESM + NodeNext everywhere.** Every package is `"type": "module"` with
  `moduleResolution: NodeNext`, so relative imports **must** carry the `.js`
  extension even in `.ts` files (`import { registerLaw } from
  './registry.js'`). Type-only imports use `import type`.
- **Strict TypeScript, no escape hatches.** `strict`,
  `noUncheckedIndexedAccess`, `useUnknownInCatchVariables` are on. Do not
  add `any`, `as` casts to dodge the checker, or `@ts-ignore`. Narrow
  `unknown` explicitly (see the validation style in
  `packages/core/src/laws.ts`).
- **Composite project references.** A new source file or package needs its
  `tsconfig.json` wired into the build graph; check `tsc -b` still works.
- **Errors are typed and speak product language.** Use the error classes in
  `packages/core/src/errors.ts` (e.g. `RuleReplayConfigurationError`) with
  messages that tell the user what to do, not what the internals did:
  `"Law id \"x\" is invalid. Use lowercase product language separated by
  dots, dashes, or underscores."`
- **Style follows the existing code**: arrow-function consts, small focused
  modules with one responsibility each (mirror the `core/src` layout),
  readonly types on public surfaces, frozen configuration/law objects,
  minimal comments — the naming carries the meaning.
- **Law IDs** are lowercase dotted product language
  (`reports.preserve-core-compliance`); keep any IDs you write in examples,
  tests, or docs consistent with that pattern.
- **Worlds are plain product data.** External resources (connections, pages,
  processes) belong to tier-owned async contexts, never inside generated
  worlds — worlds must stay cloneable, shrinkable, redactable, replayable.
- **Parity authorities get independent world clones; race contenders share
  one world; atomic attempts get fresh worlds or an explicit reset.** These
  ownership rules are semantics, not implementation detail — do not "optimize"
  them away.
- **Teardown always runs.** If setup acquires state and then fails, cleanup
  still executes; dual failures surface as an `AggregateError` containing
  both causes rather than masking the first.
- **SQL identifiers and database names are validated before interpolation**
  (PostgreSQL and MySQL packages). Never template a raw identifier into SQL.

---

## Testing conventions

- Tests live in `packages/<name>/test/*.test.ts`, discovered by the root
  `vitest.config.ts` (`packages/**/*.test.ts`).
- Tests that touch the law registry call `clearRegistry()` first.
- Live/integration tests gate themselves with `describe.skipIf(...)` on the
  environment — follow that pattern for anything needing external
  infrastructure.
- New behaviour needs *focused* coverage (a test that fails if only your
  change is reverted), not just incidental coverage through a broad suite.
- Receipt or replay changes need fixture coverage proving old receipts still
  load (see the v1/v2 migration fixtures under `packages/core/test/`).
- Determinism claims need a determinism test: same seed + path → identical
  observation, receipt hash, or schedule.

---

## Releases

Handled by `scripts/release.mjs` + Changesets; all thirteen npm packages release
as one fixed version group, with `rulereplay/rulereplay` published at the same
version through `scripts/composer-release.mjs`. You will almost never run
publish commands yourself — your job is the changeset and keeping
`npm run verify:release` green. Details in `docs/releases.md`.

---

## The website is a different world

`website/` is a vinext/Next 16 + Cloudflare Workers + Drizzle app with its
own `package.json`, lockfile, ESLint config, and Node >= 22.13 requirement.
Root scripts do not touch it and its scripts (`npm run dev|build|test|lint`
inside `website/`) do not touch the packages. Do not import from
`@rulereplay/*` source into the website or apply root conventions (e.g. the
`.js` import-extension rule) there — follow its local ESLint/Next
conventions instead.

---

## Pitfalls observed in this repo

- Forgetting the `.js` extension on a relative import — typecheck passes in
  some editors but `tsc -b` and Node ESM fail.
- Testing against `dist/` mental models: vitest resolves `@rulereplay/*` to
  `src/`, so a stale build never affects unit tests, but *does* affect
  `test:consumers` and benchmarks. When those disagree with unit tests,
  rebuild first.
- Reporting the suite green when `RULEREPLAY_TEST_DATABASE_URL`,
  `RULEREPLAY_TEST_MYSQL_URL`, or `RULEREPLAY_LIVE_BROWSER` were unset — the
  live suites silently skipped.
- Editing `docs/brief-traceability.md` status cells without the evidence to
  back them; `verify:trace --strict` and review both check this.
- Writing anything into `.local/` by hand or committing its contents — it is
  generated output.
- Adding a dependency to `packages/core`. Core's framework independence is a
  product principle (`brief.txt` §5.5); integrations are optional packages.
