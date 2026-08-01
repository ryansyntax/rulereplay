# @rulereplay/mysql

First-party MySQL execution tier for RuleReplay. It creates isolated disposable
databases, proves repository migrations against the live schema, verifies that
the server and atomicity-sensitive InnoDB tables are inside the declared
support boundary, exposes transaction and advisory-lock helpers, and records
inspectable failed databases without persisting credentials.

```ts
import { invariant, runLaw } from '@rulereplay/core';
import {
  createDisposableMySqlDatabase,
  mysql,
  mysqlAuthority,
} from '@rulereplay/mysql';

const databaseTruth = mysqlAuthority<
  { orderId: string },
  { orderId: string }
>({
  name: 'orders-database',
  async run(database, world) {
    // Query database.connectionString with your application adapter.
    return { orderId: world.orderId };
  },
});

await runLaw(
  invariant({
    id: 'orders.persist-once',
    given: { orderId: 'order-1' },
    run: (world, context) =>
      databaseTruth.run(world, context),
    must: ({ result }) => {
      if (!result.orderId) throw new Error('Order was not persisted.');
    },
  }),
  {
    tier: mysql({
      createDatabase: () =>
        createDisposableMySqlDatabase({
          connectionString:
            process.env.RULEREPLAY_TEST_MYSQL_URL ??
            'mysql://root@127.0.0.1:3306/mysql',
        }),
      async migrate(database) {
        // Apply the same migrations used in production.
      },
      migrationProof: {
        directory: 'prisma/migrations',
      },
      storageEngineProof: {
        tables: ['orders', 'outbox'],
      },
    }),
  },
);
```

The adapter supports MySQL 8.0 and 8.4 LTS. It does not claim MariaDB
compatibility: migration metadata, advisory locks, and transactional semantics
must be verified separately before another engine can be authoritative.

MySQL only guarantees transaction rollback for transaction-safe engines. The
tier therefore checks InnoDB by default after migrations. Set
`storageEngineProof: false` only for laws that make no atomicity claim and
document that decision in the law.
