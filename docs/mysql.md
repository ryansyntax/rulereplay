# MySQL assurance

`@rulereplay/mysql` is a separate first-party adapter, not a generic SQL
facade. It preserves MySQL-specific evidence: database lifecycle, migration
metadata, InnoDB storage engines, transaction semantics, named advisory locks,
and live concurrency at unique constraints.

## Support boundary

The supported production targets are MySQL 8.0 and MySQL 8.4 LTS. Both run in
the compatibility matrix. MariaDB is deliberately outside this contract:
similar SQL syntax does not prove identical migration metadata, lock behavior,
error classification, or transactional semantics.

Install only the adapter you need:

```bash
npm install --save-dev @rulereplay/core @rulereplay/mysql
```

The adapter installs `mysql2` because applications using Prisma, Drizzle, or
another ORM may not have a directly usable MySQL driver. npm will deduplicate a
compatible existing `mysql2`; callers can also provide `clientFactory` when
connection ownership or driver policy must remain application-controlled.
Unlike Playwright, the driver does not own a separately downloaded runtime
whose version must match the consuming application.

The default factory rejects `multipleStatements` and `rowsAsArray` URL modes:
both change the query boundary in ways the typed adapter cannot attest.
A reviewed custom factory may adopt a different policy explicitly.

## Authoritative tier

```ts
import {
  createDisposableMySqlDatabase,
  mysql,
  mysqlAuthority,
} from '@rulereplay/mysql';

const databaseTruth = mysqlAuthority({
  name: 'orders-database',
  async run(database, world) {
    return loadOrderTruth(
      database.connectionString,
      world.orderId,
    );
  },
});

const mysqlTier = mysql({
  createDatabase: () =>
    createDisposableMySqlDatabase({
      connectionString:
        process.env.RULEREPLAY_TEST_MYSQL_URL!,
    }),
  migrate: applyProductionMigrations,
  migrationProof: {
    directory: 'prisma/migrations',
  },
  storageEngineProof: {
    tables: ['orders', 'inventory', 'outbox'],
  },
});
```

Every generated case gets a safely named isolated database. Migration and
storage-engine proof run after server attestation and migration but before seed
or law code. The tier fails closed when:

- the server identifies as MariaDB, an unknown compatible vendor, or a release
  series outside the configured MySQL support boundary;
- repository and database migration IDs differ;
- an applied migration checksum differs from the exact repository bytes;
- a migration is incomplete, rolled back, or duplicated;
- a required table is absent or is not InnoDB;
- a law never crosses `mysqlAuthority()` or `currentMySqlDatabase()`.

Administrative and case URLs may use different credentials but must resolve to
the same declared host, port, and socket. This prevents setup on one server
from accidentally turning a same-named schema on another server into evidence.

`storageEngineProof` examines every base table by default. Supply `tables` to
bound proof to the effects named by an atomic law. Disabling it is explicit
with `storageEngineProof: false`; that should be reserved for laws making no
transactional claim.

Server proof permits MySQL 8.0 and 8.4 by default. A forward smoke test can add
an explicitly reviewed release with `serverProof.allowedSeries`; that records
the actual server version in receipt metadata but does not change RuleReplay's
published compatibility contract. `serverProof: false` is available for
non-authoritative experiments and should not be used as release evidence.

## Transactions and races

`withMySqlTransaction()` exposes stable failpoints after begin, before commit,
after commit, and after rollback. It does not claim that an after-commit
failure was rolled back. If an operation and rollback or connection cleanup
both fail, the resulting `AggregateError` retains every cause.

`withMySqlAdvisoryLock()` uses a bounded SHA-256 lock identity with `GET_LOCK`
and always attempts `RELEASE_LOCK` on the same connection. This helper is for
coordination, not transactional exclusion: MySQL named locks are
connection-scoped and are not released by commit or rollback.

The live suite proves two separate reliability properties:

- injected failures after partial writes leave request, audit, and outbox
  effects all absent in an InnoDB transaction;
- two overlapping clients claiming one unique key produce exactly one durable
  winner.

## Failure retention and cleanup

By default every case database is dropped, including after a failed law.
`failureInspection` may retain a failed database only after a private,
versioned, credential-free manifest is written successfully. The manifest
contains the database identity and deterministic run coordinates, never its
connection URL or the application error.

Use `inspectRetainedMySqlDatabase()` for read-only existence, size, connection,
and expiry metadata. Use `cleanupDisposableMySqlDatabases()` with a maintenance
URL to remove only prefix-matching databases whose encoded creation time is
older than the configured bound. Identifiers are validated before
interpolation and cleanup defaults to one hour.

## Live validation

```bash
export RULEREPLAY_TEST_MYSQL_URL=mysql://root:password@127.0.0.1:3306/mysql
npx vitest run packages/mysql/test
```

Without the environment variable, the live cases are skipped. A skipped suite
is not evidence that the MySQL tier passes.

Use a dedicated local or CI account scoped to disposable test databases. Never
give the cleanup helper a production administrative URL.
