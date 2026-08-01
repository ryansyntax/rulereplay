# RuleReplay

**Executable laws for applications that must agree.**

RuleReplay is a TypeScript assurance framework for testing behavioural guarantees
that span an entire application. It helps catch contradictions between domain
logic, state machines, databases, routes, workers, reports, browser interfaces,
audit trails, and external side effects.

```text
Cart page:           $109.00
Checkout API:        $101.00
Confirmation email:  $109.00
Orders database:     $101.00
```

Every component may pass its own tests while the product still tells conflicting
stories. RuleReplay makes the relationship between those components explicit,
generates scenarios with `fast-check`, shrinks failures, and writes deterministic
receipts that can be replayed by a developer or coding agent.

> XState maps where a workflow can go. RuleReplay proves that the rest of the
> application preserves its meaning.

## How it works

RuleReplay loads an explicit product law, generates product-shaped scenarios,
executes each scenario through the selected application tier, observes the
result, and checks the law. When a scenario breaks the law, RuleReplay repeatedly
tries smaller versions and retains only reductions that reproduce the same
structured contradiction. It then writes the minimal world, observations,
execution history, seed, shrink path, and integrity evidence to a replayable
finding receipt.

RuleReplay does not infer product intent or invent scenarios from application
code. The law author supplies the guarantee and the scenario generator;
RuleReplay supplies deterministic generation, execution, identity-preserving
shrinking, evidence, tier promotion, and exact replay.

[Read the complete execution walkthrough: how RuleReplay works](docs/how-rulereplay-works.md).

## What this catches

Failures like these rarely show up in unit tests, because each component is
individually "correct":

- The cart page, the checkout API, and the confirmation email each compute an
  order total, and one of them drifts after a discount rule changes.
- A double-clicked **Place order** button charges the card twice.
- A crash between inserting the order and reserving inventory silently
  oversells stock.
- Reordering line items changes an invoice total because of rounding.
- The account page says a subscription is active while billing says it lapsed.
- An email provider timeout leaves nobody able to say whether the receipt was
  sent, so a retry sends it twice.

RuleReplay expresses each of these as a small executable law, hammers it with
generated scenarios, and hands back a minimal, replayable counterexample when
one breaks.

## The five laws

RuleReplay keeps its main vocabulary intentionally small:

| Law | Question it answers |
| --- | --- |
| `invariant()` | What must always be true? |
| `metamorph()` | Which changes must preserve meaning? |
| `parity()` | Which independent authorities must agree? |
| `atomic()` | Which effects must commit together? |
| `race()` | How must competing actions converge? |

Supporting relations include `agree()`, `unchanged()`, `allOrNothing()`,
`oneWinner()`, `never()`, and `subsetOf()`.

## Requirements

- Node.js 20.11 or newer
- TypeScript 5.7 through 7.x
- PHP 8.2 through 8.5 and Composer 2 only when authoring PHP laws
- PostgreSQL 15–18 only when using `@rulereplay/postgres`
- MySQL 8.0 or 8.4 LTS only when using `@rulereplay/mysql`
- Playwright 1.45–1.x only when using `@rulereplay/playwright`
- XState 5.20.2–5.x only when using `@rulereplay/xstate`

The framework-independent core does not require Next.js, PostgreSQL, MySQL,
XState, Playwright, Prisma, or Vitest.
The complete tested matrix is documented in
[Compatibility](docs/compatibility.md).

The versioned, searchable documentation application lives in
[website](website), with API references, adoption recipes, and a
“choose the right law” guide generated from one typed content catalog.
Language integrations share a published
[protocol conformance corpus](docs/protocol-conformance.md) and seeded
TypeScript/PHP differential fuzzer.

PHP adoption examples are available for
[framework-independent PHP](examples/php-url-shortener),
[Laravel 12](examples/laravel-url-shortener), and
[Symfony 7.4 LTS](examples/symfony-url-shortener).

## Quick start

This repository is currently a pre-1.0 workspace under active development.
From a checked-out copy:

```bash
npm install
npm run verify
```

Release contributors should also read
[Releases](docs/releases.md); supported runtime and adapter bounds are in
[Compatibility](docs/compatibility.md).

Contributions and community participation are covered by
[CONTRIBUTING.md](CONTRIBUTING.md), [SUPPORT.md](SUPPORT.md),
[SECURITY.md](SECURITY.md), [GOVERNANCE.md](GOVERNANCE.md), and the
[Code of Conduct](CODE_OF_CONDUCT.md).

In a consuming project, install the core, CLI, and your test-runner integration:

```bash
npm install --save-dev @rulereplay/core @rulereplay/cli @rulereplay/vitest fast-check
```

Create `checkout.law.ts`:

```ts
import * as fc from 'fast-check';
import {
  agree,
  canonical,
  invariant,
  parity,
} from '@rulereplay/core';

type CheckoutWorld = {
  items: { sku: string; unitPriceCents: number; quantity: number }[];
  discountCents: number;
};

const worlds = fc.record({
  items: fc.uniqueArray(
    fc.record({
      sku: fc.string({ minLength: 1 }),
      unitPriceCents: fc.integer({ min: 1, max: 10_000 }),
      quantity: fc.integer({ min: 1, max: 5 }),
    }),
    { minLength: 1, maxLength: 5, selector: item => item.sku },
  ),
  discountCents: fc.integer({ min: 0, max: 5_000 }),
});

const cartCheckout = (world: CheckoutWorld) => {
  const subtotal = world.items.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  return {
    totalCents: Math.max(subtotal - world.discountCents, 0),
    skus: world.items.map(item => item.sku),
  };
};

const emailReceipt = (world: CheckoutWorld) => {
  const lines = [...world.items].sort((a, b) =>
    a.sku.localeCompare(b.sku),
  );
  let subtotal = 0;
  for (const line of lines) {
    subtotal += line.unitPriceCents * line.quantity;
  }
  return {
    totalCents: Math.max(subtotal - world.discountCents, 0),
    skus: lines.map(line => line.sku),
  };
};

export const totalIsNeverNegative = invariant({
  id: 'checkout.total-is-never-negative',
  description: 'No discount can charge the customer a negative amount.',
  behaviorFingerprint: { pricingRules: 'checkout-v1' },
  tags: ['critical'],
  covers: ['order-total'],
  given: worlds,
  run: cartCheckout,
  must: ({ result }) => {
    if (result.totalCents < 0) {
      throw new Error('Checkout produced a negative total.');
    }
  },
});

export const receiptMatchesCart = parity({
  id: 'checkout.receipt-matches-cart',
  description: 'The cart and the emailed receipt show the same total.',
  behaviorFingerprint: { pricingRules: 'checkout-v1' },
  given: worlds,
  authorities: {
    cart: cartCheckout,
    receipt: emailReceipt,
  },
  observe: canonical({ sort: ['skus'] }),
  must: agree(),
});
```

The receipt renders line items alphabetically while the cart keeps insertion
order — `canonical({ sort: ['skus'] })` declares that ordering incidental, so
the two authorities are compared only on what the customer is actually charged.

Run the laws:

```bash
npx rulereplay run
npx rulereplay run checkout.receipt-matches-cart
npx rulereplay run --tag critical
npx rulereplay run --seed 20260725
```

## Law examples

### Invariant

Use an invariant for a truth that must hold in every generated world.

```ts
invariant({
  id: 'billing.refunds-never-exceed-the-charge',
  given: refundWorld(),
  run: issueRefund,
  must: ({ result }) => {
    if (result.refundedCents > result.capturedCents) {
      throw new Error('Refunds exceed the captured charge.');
    }
  },
});
```

### Metamorph

Use a metamorphic law when changing incidental details must preserve business
meaning.

```ts
metamorph({
  id: 'cart.line-order-is-semantic-no-op',
  given: cartWithSeveralItems(),
  change: pipe(
    transform('reverse line-item order', world => ({
      ...world,
      items: [...world.items].reverse(),
    })),
    transform('add a zero-quantity line', addZeroQuantityLine),
  ),
  run: calculateCartTotals,
  observe: totalsTruth,
  must: unchanged(),
});
```

Applied transformation names are retained in failure receipts.

### Parity

Use parity when independent authorities claim to represent the same product
truth. Authority names must use product language; RuleReplay rejects vague
`expected` and `actual` names.

```ts
parity({
  id: 'orders.page-email-and-database-agree',
  given: orderWorld(),
  authorities: {
    orderPage: loadOrderPage,
    confirmationEmail: buildConfirmationEmail,
    database: loadOrderProjection,
  },
  observe: orderTruth,
  must: agree(),
});
```

### Atomic

Use an atomic law to inject failures at named production probes and prove that a
business transition commits all its effects or none of them.

```ts
atomic({
  id: 'checkout.effects-commit-together',
  given: cartReadyForCheckout(),
  failAt: [
    'checkout.after-order-insert',
    'checkout.after-inventory-reserve',
    'checkout.before-outbox',
    'checkout.before-commit',
  ],
  act: placeOrder,
  observe: loadCheckoutTruth,
  must: allOrNothing({
    effects: [
      'order',
      'inventoryReservation',
      'payment',
      'audit',
      'outbox',
    ],
  }),
});
```

If a crash after the order insert leaves the inventory reservation or the
confirmation email behind — or missing — the law fails with the exact injected
failpoint. Production code can accept a no-op-compatible probe:

```ts
const probe = dependencies.probe ?? noopRuleReplayProbe;

await probe.hit('checkout.after-order-insert', {
  orderId,
});
```

### Provider boundaries

Use first-class accepted, rejected, and unknown outcomes to prove that results
from an external provider — an email service, a payment gateway, an SMS
gateway — are durably recorded and retries retain one deterministic delivery
identity.

```ts
invariant({
  id: 'email.confirmation-outcomes-are-durable',
  given: confirmationEmailWorld(),
  run: sendConfirmationAndLoadBoundary,
  must: providerBoundary(),
});
```

`deliveryIdentity()` derives an occurrence-scoped idempotency key.
`providerAccepted()`, `providerRejected()`, and `providerUnknown()` preserve the
provider's actual disposition without guessing across an ambiguous network
failure. See [Provider-boundary contracts](docs/provider-boundaries.md).

### Fencing tokens

Use `fencingTokens()` when a lease or claim can be superseded while the old
worker is still running. Ordered `fencingClaim()` and `fencedMutation()` events
prove that only the newest accepted claimant can apply a write, while allowing
writes that genuinely happened before supersession. See
[Fencing-token assertions](docs/fencing-tokens.md).

### Race

Use a race law to release callers together and verify their final convergence.

```ts
race({
  id: 'checkout.double-submit-charges-once',
  given: cartReadyForCheckout(),
  contenders: {
    count: 8,
    act: placeOrder,
  },
  observe: loadPaymentTruth,
  must: oneWinner({
    loserStatus: 409,
    providerCalls: 1,
  }),
});
```

Eight concurrent submits of the same cart must produce exactly one order, one
call to the payment provider, and rejected duplicates — never two charges.

For an exact interleaving, add a `raceSchedule()` and await named
`checkpoint()` calls inside each contender. RuleReplay persists the planned and
released turns plus normalized contender outcomes, then injects that schedule
during receipt replay. See
[Deterministic race schedules](docs/deterministic-races.md).

## Generated worlds

RuleReplay accepts native `fast-check` arbitraries, literal worlds, and async world
factories. Convenience generators keep scenarios expressed in product language:

```ts
const world = generatedWorld({
  warehouses: between(1, 3),
  items: collection(cartItemArbitrary, {
    min: 1,
    max: 5,
    uniqueBy: item => item.sku,
  }),
  discountCode: sometimes({ frequency: 0.4 }),
  now: new Date('2026-07-25T00:00:00.000Z'),
});
```

Use `riskWeighted()` to make high-yield identity, history, retry, and concurrency
scenarios occur more often while retaining shrinking.

## Semantic observations

Authorities often return timestamps, trace IDs, row-ordering differences, or
provider metadata that should not affect agreement. Compare only the product
truth:

```ts
const orderTruth = canonical({
  sort: [
    'lineItemSkus',
    'appliedDiscountCodes',
  ],
  omit: [
    'generatedAt',
    'traceId',
    'provider.metadata',
  ],
});
```

When observations disagree, RuleReplay reports domain-oriented paths and authority
names instead of a generic object mismatch.

## Execution tiers

One law can move through progressively more realistic tiers:

```text
Pure → Model → PostgreSQL or MySQL → Route → Worker → Browser
```

- Pure runs generate broadly and shrink cheaply.
- Model runs compare bounded workflow paths.
- PostgreSQL runs prove selectors, migrations, transactions, and locks.
- MySQL runs prove migration bytes, InnoDB effects, transactions, and
  overlapping database claims.
- Route runs invoke real Next.js App Router handlers.
- Worker runs execute background-job authorities.
- Browser runs confirm selected minimal worlds through Playwright.

Authoritative PostgreSQL tiers can set
`migrationProof: { directory: 'prisma/migrations' }` to derive and compare
repository IDs, file checksums, completed database records, and rollback state
before any seed or law code runs. See
[Automatic PostgreSQL migration proof](docs/postgres-migration-proof.md).

For repeated authoritative cases, `DatabaseTemplateManager` reuses migrated
templates behind serialized leases, private manifests, proof-input
invalidation, expiry, and a hard ownership bound. A PostgreSQL tier can retain
a failed database with `failureInspection`; retention occurs only after a
credential-free inspection manifest is safely written. See
[PostgreSQL inspection and managed templates](docs/postgres-inspection-and-templates.md).

The separate `@rulereplay/mysql` adapter supports MySQL 8.0 and 8.4 LTS. It
creates isolated databases, verifies completed migration records and exact
checksums, checks InnoDB before law execution, distinguishes post-commit
failures from rollback, and requires a real MySQL boundary for authoritative
evidence. MariaDB is not silently treated as compatible. See
[MySQL assurance](docs/mysql.md).

Tier promotion is explicit:

```ts
parity({
  id: 'checkout.receipt-matches-cart',
  given: checkoutWorld(),
  authorities: {
    cart: calculateCartTotals,
    receipt: calculateReceiptTotals,
  },
  must: agree(),
  tiers: {
    pure: {
      runs: 1_000,
    },
    postgres: {
      runs: 20,
      promote: 'minimal-counterexamples',
    },
    route: {
      promote: 'confirmed-postgres-failures',
    },
  },
});
```

For multiple laws and tiers, define one reusable `promotionPlan()` and execute
it with `runPromotionPlan()`. Each tier receives a separate bounded worker
pool, policies fail closed, and results remain deterministic in law/tier order.
See [Promotion plans and tier pools](docs/promotion-plans.md).

Every result exposes case throughput, cache hit rate, shrink time, adapter
setup/execution/teardown time, and total tier duration.
`aggregateRunMetrics()` produces weighted totals and per-tier metrics. See
[Run metrics](docs/metrics.md).

RuleReplay refuses to label an in-memory execution as authoritative proof.
Authoritative custom tiers require an execution boundary, while the built-in
model, route, and browser tiers also attest that an XState path, Next.js
handler/action, or browser authority actually ran.

## Configuration

Create `rulereplay.config.ts`:

```ts
import { defineConfig } from '@rulereplay/core';

export default defineConfig({
  receiptsDirectory: '.rulereplay/findings',
  failClosed: true,
  criticalCoverage: [
    'order-total',
    'audit-trail',
  ],
  runs: {
    pure: 1_000,
    model: 100,
    postgres: 40,
    route: 20,
    browser: 5,
  },
  performance: {
    pureWorkers: 'auto',
    postgresWorkers: 4,
    browserWorkers: 2,
    cache: true,
  },
  postgres: {
    disposable: true,
    requireAllMigrations: true,
    useTemplateDatabase: true,
  },
  redact: [
    '**.token',
    '**.password',
    '**.authorization',
    '**.emailBody',
  ],
});
```

Runtime tiers and one reusable `promotionPlan` can be exposed through a typed
`RuleReplayProjectDefinition`. Then plain `rulereplay run` executes the complete plan;
`--tier` remains a deliberate single-tier override. See
[CLI plans, summaries, and verification](docs/cli-verification.md).

RuleReplay uses typed, independently versioned cache namespaces for generated
worlds, stable observations, schema metadata, migration state, database
templates, and known-successful pure proofs. Namespace envelopes fail closed
on stale or poisoned data, while package, configuration, schema, and migration
changes invalidate their entire scope. Known-success caching additionally
requires an explicit `behaviorFingerprint`, so closed-over behavior is never
reused from function source text alone. See
[Deterministic cache architecture](docs/caching.md).

## Failure receipts and replay

A failed generated law is shrunk and written to:

```text
.rulereplay/findings/RULEREPLAY-0001/
  finding.md
  receipt.json
  world.json
  observations.json
  history.json
  evidence-manifest.json
  replay.sh
  replay-result.json   # written after every replay attempt
  replay-success.json  # legacy-compatible passing replay marker
```

The versioned receipt includes the law, tier, minimal world, authority
observations, seed, fast-check path, complete shrink decisions and timing,
failure identity, transformations, event/source/state evidence, execution
tiers, environment metadata, and replay command. Schema v4 adds structured
visual evidence while preserving v3 canonical typed worlds. Schema v1, v2,
and v3 receipts migrate safely in memory; malformed or unknown future versions
fail closed. A SHA-256 evidence manifest binds receipt sidecars. See
[Receipt schema and evolution](docs/receipts.md).

```bash
npx rulereplay replay RULEREPLAY-0001
npx rulereplay replay RULEREPLAY-0001 --open
npx rulereplay open
npx rulereplay open RULEREPLAY-0001
npx rulereplay report RULEREPLAY-0001 --output RULEREPLAY-0001.html
npx rulereplay report --output .rulereplay/report
npx rulereplay investigate RULEREPLAY-0001 --agent codex
```

Common sensitive fields are redacted by default before a receipt reaches disk.
Add project-specific redaction paths for private business data.
Every replay writes private evidence bound to the exact receipt hash and
classifies the outcome as reproduced, passed after repair, failed differently,
or execution error. An unrelated failure never counts as replay success.

## CLI

```text
rulereplay run [law-id] [--tier pure] [--tag critical]
rulereplay list
rulereplay inspect <law-id>
rulereplay replay <RULEREPLAY-id> [--open]
rulereplay open [RULEREPLAY-id|path] [--no-browser] [--port 4173]
rulereplay report [RULEREPLAY-id|path] [--output path]
rulereplay docs [--output rulereplay-laws.md]
rulereplay verify
rulereplay investigate <RULEREPLAY-id> [--agent codex]
rulereplay clean --database-url <admin-url>
```

With a configured promotion plan, `rulereplay run` reports unique law counts,
per-tier totals, wall duration, cache hit rate, and findings in both text and
versioned JSON. `rulereplay verify` fails closed on uncovered
`criticalCoverage`, invalid critical-law mappings, failpoints, tier-promotion
policies, and findings without receipt-matched successful replay evidence. See
[CLI plans, summaries, and verification](docs/cli-verification.md).
`rulereplay clean` selects the PostgreSQL or MySQL cleanup adapter from the
administrative URL and removes only matching disposable databases at least one
hour old unless `--older-than-ms` is supplied explicitly.
The [RuleReplay Viewer](docs/viewer.md) renders a validated finding or a
filterable project index locally, compares exact replay results, and exports
self-contained static reports without external resources.

## Packages

| Package | Purpose |
| --- | --- |
| `@rulereplay/core` | Laws, generators, relations, observations, tiers, execution, receipts, replay, caching, probes, and redaction |
| `@rulereplay/protocol` | Versioned language-neutral worker messages, manifests, portable generators, and values |
| `@rulereplay/php` | Persistent Node-to-PHP worker pools and native PHP law proxies |
| `@rulereplay/view-model` | Stable receipt-backed finding and project presentation models for all five law kinds |
| `@rulereplay/viewer` | Interactive, self-contained finding investigations and project reports |
| `@rulereplay/vitest` | Law registration, filtering, receipt and HTML Viewer attachments, reporter, CI, and IDE-readable test names |
| `@rulereplay/cli` | Run, replay, open, report, inspect, document, verify, investigate, and clean commands |
| `@rulereplay/next` | App Router requests, dynamic params, response observations, and server-action authorities |
| `@rulereplay/postgres` | Disposable databases, templates, migrations, transactions, advisory locks, and Prisma adapters |
| `@rulereplay/mysql` | Disposable databases, migration checksums, InnoDB proof, transactions, advisory locks, races, and failed-database inspection |
| `@rulereplay/xstate` | XState v5 bounded paths, coverage, execution, and model/runtime parity |
| `@rulereplay/playwright` | Browser authorities, visible-state observations, screenshots, and replay fixtures |
| `@rulereplay/agent` | Redacted repair packets, relevant-symbol extraction, transaction maps, scoped mutation assurance, and patch verification |

All integrations are optional. Applications can also define custom authorities
and tiers with `authority()` and `defineTier()`.

The Composer package `rulereplay/rulereplay` provides native PHP law classes,
contexts, probes, generators, assertions, and worker binaries.

## PHP applications

Install the Composer authoring SDK beside the optional Node bridge:

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
```

Create a root `rulereplay.php`. The CLI discovers it automatically, so PHP
projects use the same commands, shrinking, receipts, and replay workflow:

```bash
vendor/bin/rulereplay run
vendor/bin/rulereplay replay RULEREPLAY-0001
vendor/bin/rulereplay verify
```

All five laws are available natively. PHP workers are persistent for normal
callbacks and isolated across race contenders; the CLI closes the pool after
every command. See [PHP applications](docs/php.md) and the
[runnable PHP URL-shortener](examples/php-url-shortener/README.md).

## Vitest

Register laws as ordinary Vitest cases:

```ts
import { registerRuleReplay } from '@rulereplay/vitest';
import { receiptMatchesCart } from './checkout.law.js';

registerRuleReplay(receiptMatchesCart, {
  runs: 1_000,
  concurrent: true,
});
```

Each test receives an IDE-readable name:

```text
RuleReplay · parity · checkout.receipt-matches-cart · pure
```

Failures attach the machine-readable receipt and repair-packet path.

## Next.js routes

Invoke an App Router handler without booting a server:

```ts
import { jsonRequest, nextRoute } from '@rulereplay/next';
import { POST } from '@/app/api/orders/[orderId]/checkout/route';

const checkoutRoute = nextRoute({
  name: 'checkout-route',
  handler: POST,
  request: world =>
    jsonRequest(
      'http://localhost/api/orders/checkout',
      world.payload,
      {
        headers: {
          authorization: `Bearer ${world.token}`,
        },
      },
    ),
  params: world => ({
    orderId: world.orderId,
  }),
});
```

JSON, form-encoded, multipart, cookies, headers, dynamic params, response bodies,
and `waitUntil` context are supported.

## Design principles

- Keep laws readable in ordinary product language.
- Preserve stable identity and fail closed on ambiguity.
- Compare genuinely independent authorities.
- Generate broadly in cheap tiers and promote only minimal cases.
- Make deterministic replay and diagnostic quality first-class features.
- Keep realistic tiers isolated, bounded, and safe to tear down.
- Never persist secrets casually.

RuleReplay does not infer product intent or prove an entire application correct. It
makes a small set of explicit guarantees generative, executable, realistic, and
replayable.

## Development

```bash
npm test
npm run typecheck
npm run build
npm run verify
npm run test:consumers
npm run benchmark
```

Tests live beside each package under `packages/*/test`. The root TypeScript build
uses project references, and the root Vitest configuration resolves workspace
packages directly to their source.

Further documentation:

- [How RuleReplay works](docs/how-rulereplay-works.md)
- [Architecture](docs/architecture.md)
- [PHP applications](docs/php.md)
- [Authoring laws](docs/authoring-laws.md)
- [Integration guide](docs/integrations.md)
- [Compatibility](docs/compatibility.md)
- [Performance benchmarks](docs/benchmarks.md)
- [Release process](docs/releases.md)
- [Full brief traceability](docs/brief-traceability.md)
- [Runnable end-to-end example](examples/supplier-assurance/README.md) — a
  complete worked application with laws across every tier
- [Runnable PHP URL-shortener](examples/php-url-shortener/README.md) — all
  five laws through native PHP workers

## License

MIT
