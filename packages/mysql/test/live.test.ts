import {
  ConcurrencyBarrier,
  allOrNothing,
  atomic,
  clearRegistry,
  invariant,
  oneWinner,
  race,
  raceSchedule,
  runLaw,
} from '@rulereplay/core';
import {
  mkdir,
  mkdtemp,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cleanupDisposableMySqlDatabases,
  createDisposableMySqlDatabase,
  currentMySqlDatabase,
  mysql,
  mysqlAuthority,
  readMySqlMigrationManifest,
  withMySqlClient,
  withMySqlTransaction,
} from '@rulereplay/mysql';
import type {
  DisposableMySqlDatabase,
} from '@rulereplay/mysql';
import {
  describe,
  expect,
  it,
} from 'vitest';

const connectionString =
  process.env.RULEREPLAY_TEST_MYSQL_URL;
const forwardSmokeSeries =
  process.env.RULEREPLAY_TEST_MYSQL_SERIES;
const serverProof = forwardSmokeSeries
  ? {
      allowedSeries: [
        '8.0',
        '8.4',
        forwardSmokeSeries,
      ],
    }
  : {};

const numberValue = (
  value: unknown,
): number =>
  typeof value === 'bigint'
    ? Number(value)
    : typeof value === 'string'
      ? Number(value)
      : typeof value === 'number'
        ? value
        : 0;

describe.skipIf(!connectionString)(
  'live MySQL integration',
  () => {
    it('creates an isolated migrated database, proves migration bytes and InnoDB, executes a transaction, and tears down', async () => {
      clearRegistry();
      const migrationDirectory = await mkdtemp(
        join(tmpdir(), 'rulereplay-live-mysql-'),
      );
      await mkdir(
        join(migrationDirectory, '001_initial'),
      );
      const migrationSql = `
        CREATE TABLE law_truth (
          id integer PRIMARY KEY,
          status varchar(32) NOT NULL
        ) ENGINE=InnoDB
      `;
      await writeFile(
        join(
          migrationDirectory,
          '001_initial',
          'migration.sql',
        ),
        migrationSql,
      );
      const manifest =
        await readMySqlMigrationManifest(
          migrationDirectory,
        );
      const created: DisposableMySqlDatabase[] = [];
      const tier = mysql<
        boolean,
        DisposableMySqlDatabase
      >({
        runs: 1,
        serverProof,
        async createDatabase() {
          const database =
            await createDisposableMySqlDatabase({
              connectionString: connectionString!,
              prefix: 'rulereplay_live_mysql_',
            });
          created.push(database);
          return database;
        },
        migrate: database =>
          withMySqlClient(
            database.connectionString,
            async client => {
              await client.query(migrationSql);
              await client.query(`
                CREATE TABLE _prisma_migrations (
                  migration_name varchar(191) PRIMARY KEY,
                  checksum char(64) NOT NULL,
                  finished_at datetime(3),
                  rolled_back_at datetime(3)
                ) ENGINE=InnoDB
              `);
              await client.query(
                `INSERT INTO _prisma_migrations
                   (migration_name, checksum, finished_at)
                 VALUES (?, ?, NOW(3))`,
                [
                  '001_initial',
                  manifest.files[0]?.hash ?? '',
                ],
              );
            },
          ),
        migrationProof: {
          directory: migrationDirectory,
        },
      });
      const databaseTruth = mysqlAuthority<
        boolean,
        {
          status: string;
          rows: number;
        }
      >({
        name: 'mysql-law-truth',
        async run(database) {
          return withMySqlClient(
            database.connectionString,
            async client => {
              await withMySqlTransaction(
                client,
                transaction =>
                  transaction
                    .query(
                      `INSERT INTO law_truth (id, status)
                       VALUES (?, ?)`,
                      [1, 'RED'],
                    )
                    .then(() => undefined),
                { isolation: 'serializable' },
              );
              const result = await client.query<{
                status: string;
                row_count: number | bigint | string;
              }>(
                `SELECT MIN(status) AS status,
                        COUNT(*) AS row_count
                   FROM law_truth`,
              );
              return {
                status:
                  result.rows[0]?.status ?? '',
                rows: numberValue(
                  result.rows[0]?.row_count,
                ),
              };
            },
          );
        },
      });
      const law = invariant({
        id: 'mysql.live-migration-transaction',
        given: true,
        run: (world, context) =>
          databaseTruth.run(world, context),
        must: ({ result }) => {
          expect(result).toEqual({
            status: 'RED',
            rows: 1,
          });
        },
      });

      try {
        const run = await runLaw(law, {
          tier,
          runs: 1,
          seed: 1,
          cache: false,
          receipts: false,
        });
        expect(
          run.status,
          run.finding?.receipt.error.message,
        ).toBe('passed');
      } finally {
        await Promise.all(
          created.map(database =>
            database.dispose().catch(() => undefined),
          ),
        );
      }
    }, 30_000);

    it('rolls back every injected transition boundary in a live InnoDB transaction', async () => {
      clearRegistry();
      const created: DisposableMySqlDatabase[] = [];
      const tier = mysql<
        { transitionId: number },
        DisposableMySqlDatabase
      >({
        runs: 1,
        serverProof,
        async createDatabase() {
          const database =
            await createDisposableMySqlDatabase({
              connectionString: connectionString!,
              prefix: 'rulereplay_live_mysql_atomic_',
            });
          created.push(database);
          return database;
        },
        migrate: database =>
          withMySqlClient(
            database.connectionString,
            client =>
              client
                .query(`
                  CREATE TABLE transition_effect (
                    transition_id integer NOT NULL,
                    kind varchar(32) NOT NULL,
                    PRIMARY KEY (transition_id, kind)
                  ) ENGINE=InnoDB
                `)
                .then(() => undefined),
          ),
      });
      const observeEffects = async (): Promise<{
        request: number;
        audit: number;
        outbox: number;
      }> => {
        const database =
          currentMySqlDatabase<DisposableMySqlDatabase>();
        return withMySqlClient(
          database.connectionString,
          async client => {
            const query = await client.query<{
              request: number | bigint | string;
              audit: number | bigint | string;
              outbox: number | bigint | string;
            }>(`
              SELECT
                SUM(kind = 'request') AS request,
                SUM(kind = 'audit') AS audit,
                SUM(kind = 'outbox') AS outbox
              FROM transition_effect
            `);
            return {
              request: numberValue(
                query.rows[0]?.request,
              ),
              audit: numberValue(
                query.rows[0]?.audit,
              ),
              outbox: numberValue(
                query.rows[0]?.outbox,
              ),
            };
          },
        );
      };
      const law = atomic<
        { transitionId: number },
        {
          request: number;
          audit: number;
          outbox: number;
        }
      >({
        id: 'mysql.live-transition-rolls-back-together',
        given: { transitionId: 1 },
        failAt: [
          'transition.after-request',
          'transition.after-audit',
        ],
        async reset(world) {
          const database =
            currentMySqlDatabase<DisposableMySqlDatabase>();
          await withMySqlClient(
            database.connectionString,
            client =>
              client
                .query(
                  'TRUNCATE TABLE transition_effect',
                )
                .then(() => undefined),
          );
          return { ...world };
        },
        async act(world, context) {
          const database =
            currentMySqlDatabase<DisposableMySqlDatabase>();
          await withMySqlClient(
            database.connectionString,
            client =>
              withMySqlTransaction(
                client,
                async transaction => {
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES (?, 'request')`,
                    [world.transitionId],
                  );
                  await context.probe.hit(
                    'transition.after-request',
                  );
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES (?, 'audit')`,
                    [world.transitionId],
                  );
                  await context.probe.hit(
                    'transition.after-audit',
                  );
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES (?, 'outbox')`,
                    [world.transitionId],
                  );
                },
                { isolation: 'serializable' },
              ),
          );
        },
        observe: observeEffects,
        must: allOrNothing({
          effects: ['request', 'audit', 'outbox'],
        }),
      });

      try {
        const run = await runLaw(law, {
          tier,
          runs: 1,
          seed: 7,
          cache: false,
          receipts: false,
        });
        expect(
          run.status,
          run.finding?.receipt.error.message,
        ).toBe('passed');
      } finally {
        await Promise.all(
          created.map(database =>
            database.dispose().catch(() => undefined),
          ),
        );
      }
    }, 30_000);

    it('admits exactly one winner under overlapping live database claims', async () => {
      clearRegistry();
      const created: DisposableMySqlDatabase[] = [];
      const barrier = new ConcurrencyBarrier(2, {
        name: 'live MySQL claim barrier',
        timeoutMs: 5_000,
      });
      const tier = mysql<
        { slug: string },
        DisposableMySqlDatabase
      >({
        runs: 1,
        serverProof,
        async createDatabase() {
          const database =
            await createDisposableMySqlDatabase({
              connectionString: connectionString!,
              prefix: 'rulereplay_live_mysql_race_',
            });
          created.push(database);
          return database;
        },
        migrate: database =>
          withMySqlClient(
            database.connectionString,
            client =>
              client
                .query(`
                  CREATE TABLE slug_claim (
                    slug varchar(191) PRIMARY KEY
                  ) ENGINE=InnoDB
                `)
                .then(() => undefined),
          ),
      });
      const law = race<
        { slug: string },
        { claims: number }
      >({
        id: 'mysql.live-concurrent-claim-has-one-winner',
        given: { slug: 'critical-link' },
        schedule: raceSchedule(
          [
            {
              contender: 0,
              checkpoint: 'ready-to-claim',
            },
            {
              contender: 1,
              checkpoint: 'ready-to-claim',
            },
          ],
          {
            name: 'mysql unique claim',
            timeoutMs: 5_000,
          },
        ),
        contenders: {
          count: 2,
          async act(world, { checkpoint }) {
            const database =
              currentMySqlDatabase<DisposableMySqlDatabase>();
            return withMySqlClient(
              database.connectionString,
              async client => {
                await checkpoint('ready-to-claim');
                await barrier.arrive();
                const query = await client.query(
                  `INSERT IGNORE INTO slug_claim (slug)
                   VALUES (?)`,
                  [world.slug],
                );
                return {
                  winner:
                    query.affectedRows === 1,
                };
              },
            );
          },
        },
        async observe() {
          const database =
            currentMySqlDatabase<DisposableMySqlDatabase>();
          return withMySqlClient(
            database.connectionString,
            async client => {
              const query = await client.query<{
                claims: number | bigint | string;
              }>(
                `SELECT COUNT(*) AS claims
                   FROM slug_claim`,
              );
              return {
                claims: numberValue(
                  query.rows[0]?.claims,
                ),
              };
            },
          );
        },
        must: oneWinner({ claims: 1 }),
      });

      try {
        const run = await runLaw(law, {
          tier,
          runs: 1,
          seed: 8,
          cache: false,
          receipts: false,
        });
        expect(
          run.status,
          run.finding?.receipt.error.message,
        ).toBe('passed');
      } finally {
        await Promise.all(
          created.map(database =>
            database.dispose().catch(() => undefined),
          ),
        );
      }
    }, 30_000);

    it('discovers and removes an abandoned disposable database', async () => {
      const prefix =
        'rulereplay_live_mysql_cleanup_';
      const database =
        await createDisposableMySqlDatabase({
          connectionString: connectionString!,
          prefix,
        });
      try {
        const removed =
          await cleanupDisposableMySqlDatabases({
            connectionString: connectionString!,
            prefix,
            olderThanMs: 0,
          });
        expect(removed).toContain(database.name);
        await withMySqlClient(
          connectionString!,
          async client => {
            const query = await client.query<{
              database_name: string;
            }>(
              `SELECT SCHEMA_NAME AS database_name
                 FROM information_schema.SCHEMATA
                WHERE SCHEMA_NAME = ?`,
              [database.name],
            );
            expect(query.rows).toEqual([]);
          },
        );
      } finally {
        await database
          .dispose()
          .catch(() => undefined);
      }
    }, 30_000);
  },
);
