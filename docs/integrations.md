# Integration guide

## PHP

Native PHP applications define laws in `rulereplay.php` with the
`rulereplay/rulereplay` Composer SDK. The CLI discovers that project
automatically and runs it through `@rulereplay/php`:

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
vendor/bin/rulereplay run
```

The Composer SDK includes all five law types, portable generators, callback
contexts, probes, race checkpoints, and the worker executable. Framework
bootstraps may be loaded once in the project file; cross-process race state
must live in a real shared service. See [PHP applications](php.md) and the
[URL-shortener example](../examples/php-url-shortener/README.md).

## PostgreSQL

Create an explicit tier in `rulereplay.config.ts`:

```ts
import { postgres, createDisposableDatabase } from '@rulereplay/postgres';

const databaseTier = () =>
  postgres({
    runs: 20,
    createDatabase: () =>
      createDisposableDatabase({
        connectionString: process.env.DATABASE_URL!,
      }),
    migrate: applyMigrations,
    migrationProof: {
      directory: 'prisma/migrations',
    },
    seed: seedWorld,
  });

export default defineConfig({
  tiers: {
    postgres: databaseTier,
  },
});
```

Use migrated templates when setup dominates execution time. Keep administrative
connections pointed at a maintenance database, never at the database being
dropped. `rulereplay clean` is prefix-scoped, recovers abandoned template
databases, and leaves databases newer than one hour alone by default.

`DatabaseTemplateManager` adds versioned private manifests, proof-input
invalidation, serialized leases, expiry, and a hard per-process template bound.
Configure `failureInspection` on the tier to retain a failed database only
after a bounded credential-free manifest is durable, then inspect it through
the read-only helper. See
[PostgreSQL inspection and managed templates](postgres-inspection-and-templates.md).

Automatic migration proof reads repository file bytes and applied database
records after migration but before seeding. Prisma checksums are verified by
default; generic migration systems can configure their table and columns. See
[Automatic PostgreSQL migration proof](postgres-migration-proof.md).

## MySQL

Use `@rulereplay/mysql` when MySQL itself is an application boundary. The
adapter creates isolated databases, proves exact migration bytes against
completed live records, verifies InnoDB before atomic laws execute, and
requires an actual database access before a run can be called authoritative.

```ts
import {
  createDisposableMySqlDatabase,
  mysql,
} from '@rulereplay/mysql';

const mysqlTier = () =>
  mysql({
    createDatabase: () =>
      createDisposableMySqlDatabase({
        connectionString:
          process.env.RULEREPLAY_TEST_MYSQL_URL!,
      }),
    migrate: applyMigrations,
    migrationProof: {
      directory: 'prisma/migrations',
    },
    storageEngineProof: {
      tables: ['orders', 'outbox'],
    },
  });
```

MySQL 8.0 and 8.4 LTS are supported and tested independently. MariaDB is not
silently treated as compatible. See [MySQL assurance](mysql.md) for
transactions, advisory locks, failed-database inspection, cleanup, driver
ownership, and the live gate. `rulereplay clean --database-url <mysql-url>`
routes to this adapter by URL protocol.

## XState

```ts
const paths = fromMachine(remediationMachine, {
  maxSteps: 8,
  strategy: 'shortest',
});
```

Use `xstateModelAuthority()` for the model and `runtimePathAuthority()` for an
independent event-to-production mapping. Pass an `XStateCoverageTracker` to
report missing states, transitions, guards, and actions.

`xstateTier()` fails closed when the law never executes an XState model path
or runtime path. A pure calculation cannot pass merely because the run was
labelled `model`.

## Next.js

`nextRoute()` invokes a real App Router handler with standard `Request` and
`Response` objects. Dynamic params are promises, matching current App Router
semantics. Route-owned `waitUntil` work is awaited by default so background
persistence failures become law failures.

Use `routeRequest()`, `jsonRequest()`, or `multipartRequest()` for bodies,
headers, and cookies.

`nextRouteTier()` fails closed unless the law actually calls a `nextRoute()`
or `serverActionAuthority()` boundary. The resulting receipt records route
handler and server-action counts.

## Playwright

Configure the browser tier explicitly:

```ts
const browser = () =>
  playwrightTier({
    baseURL: 'http://localhost:3000',
    screenshot: 'on-failure',
    trace: 'on-failure',
  });
```

Each authority receives its own page:

```ts
const portal = browserAuthority({
  name: 'supplier-portal',
  start: world => `/supplier/${world.token}`,
  observe: ({ page }) =>
    observeVisibleState(page, {
      nextAction: { testId: 'next-action' },
      missing: {
        testId: 'missing-requirement',
        kind: 'texts',
        sort: true,
      },
    }),
});
```

Use the pure tier for exploration. Browser laws should normally replay a small
counterexample. `playwrightTier()` fails closed unless at least one
`browserAuthority()` executes, even though the tier still guarantees context
cleanup when that configuration failure is found.

## Vitest

```ts
registerRuleReplay(laws, {
  tiers: {
    postgres: databaseTier,
    browser: browserTier,
  },
});
```

`RULEREPLAY_LAW`, `RULEREPLAY_TAG`, and `RULEREPLAY_TIER` support CI selection. A selected
realistic tier without an adapter fails closed.

## Agent repair packets

```bash
npx rulereplay investigate RULEREPLAY-0001 --agent codex
```

The packet adds ranked symbols, an inferred transaction map, agreement evidence,
a redacted repair context, and acceptance criteria to the finding directory.
Run `verifyRepair()` from `@rulereplay/agent` when an automated repair workflow
needs command-by-command proof without shell interpolation. Finding-scoped
acceptance also requires a focused mutation: the affected law must pass before
the defect, fail with law-specific evidence during it, and the source must be
byte-restored before final verification. Source analysis, mutation targets,
transaction-map inputs, and reports remain scoped to the repository, and
timed-out process groups are force-terminated after a bounded grace period.
See [Mutation assurance for repairs](mutation-assurance.md).
