import {
  ConcurrencyBarrier,
  allOrNothing,
  atomic,
  clearRegistry,
  invariant,
  oneWinner,
  race,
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
  cleanupDisposableDatabases,
  createDatabaseTemplate,
  createDisposableDatabase,
  currentPostgresDatabase,
  DatabaseTemplateManager,
  postgres,
  postgresAuthority,
  readMigrationManifest,
  withPostgresClient,
  withTransaction,
} from '@rulereplay/postgres';
import type {
  DisposableDatabase,
  ManagedDatabaseTemplate,
} from '@rulereplay/postgres';
import {
  describe,
  expect,
  it,
} from 'vitest';

const connectionString =
  process.env.RULEREPLAY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'live PostgreSQL integration',
  () => {
    it('clones a migrated template, automatically proves migrations, executes a transactional law, and tears down', async () => {
      clearRegistry();
      const migrationDirectory = await mkdtemp(
        join(tmpdir(), 'rulereplay-live-migrations-'),
      );
      await mkdir(
        join(migrationDirectory, '001_initial'),
      );
      const migrationSql = `
        CREATE TABLE law_truth (
          id integer PRIMARY KEY,
          status text NOT NULL
        )
      `;
      await writeFile(
        join(
          migrationDirectory,
          '001_initial',
          'migration.sql',
        ),
        migrationSql,
      );
      const manifest = await readMigrationManifest(
        migrationDirectory,
      );
      const template = await createDatabaseTemplate({
        connectionString: connectionString!,
        prefix: 'rulereplay_live_template_',
        async migrate(database) {
          await withPostgresClient(
            database.connectionString,
            async client => {
              await client.query(migrationSql);
              await client.query(`
                CREATE TABLE _prisma_migrations (
                  migration_name text PRIMARY KEY,
                  checksum text NOT NULL,
                  finished_at timestamptz,
                  rolled_back_at timestamptz
                )
              `);
              await client.query(
                `INSERT INTO _prisma_migrations
                   (migration_name, checksum, finished_at)
                 VALUES ($1, $2, now())`,
                [
                  '001_initial',
                  manifest.files[0]!.hash,
                ],
              );
            },
          );
        },
      });
      const created: DisposableDatabase[] = [];
      try {
        const tier = postgres<boolean, DisposableDatabase>({
          runs: 1,
          async createDatabase() {
            const database = await template.clone({
              prefix: 'rulereplay_live_case_',
            });
            created.push(database);
            return database;
          },
          migrationProof: {
            directory: migrationDirectory,
          },
        });
        const databaseTruth = postgresAuthority<
          boolean,
          {
            status: string;
            rows: number;
          }
        >({
          name: 'postgres-law-truth',
          async run(database) {
            return withPostgresClient(
              database.connectionString,
              async client => {
                await withTransaction(
                  client,
                  async transaction => {
                    await transaction.query(
                      `INSERT INTO law_truth (id, status)
                       VALUES ($1, $2)`,
                      [1, 'RED'],
                    );
                  },
                  {
                    isolation: 'serializable',
                  },
                );
                const result = await client.query<{
                  status: string;
                  rows: string;
                }>(
                  `SELECT min(status) AS status,
                          count(*)::text AS rows
                     FROM law_truth`,
                );
                return {
                  status: result.rows[0]?.status ?? '',
                  rows: Number(result.rows[0]?.rows ?? 0),
                };
              },
            );
          },
        });
        const law = invariant({
          id: 'postgres.live-template-transaction',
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
        const result = await runLaw(law, {
          tier,
          runs: 1,
          seed: 1,
          cache: false,
          receipts: false,
        });
        expect(
          result.status,
          result.finding?.receipt.error.message,
        ).toBe('passed');
      } finally {
        await Promise.all(
          created.map(database =>
            database.dispose().catch(() => undefined),
          ),
        );
        await template.dispose();
      }
    });

    it('rolls back every injected transition boundary in a live transaction', async () => {
      clearRegistry();
      const created: DisposableDatabase[] = [];
      const tier = postgres<
        { transitionId: number },
        DisposableDatabase
      >({
        runs: 1,
        async createDatabase() {
          const database =
            await createDisposableDatabase({
              connectionString: connectionString!,
              prefix: 'rulereplay_live_atomic_',
            });
          created.push(database);
          return database;
        },
        migrate: database =>
          withPostgresClient(
            database.connectionString,
            client =>
              client
                .query(`
                  CREATE TABLE transition_effect (
                    transition_id integer NOT NULL,
                    kind text NOT NULL,
                    PRIMARY KEY (transition_id, kind)
                  )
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
          currentPostgresDatabase<DisposableDatabase>();
        return withPostgresClient(
          database.connectionString,
          async client => {
            const result = await client.query<{
              request: string;
              audit: string;
              outbox: string;
            }>(`
              SELECT
                count(*) FILTER (
                  WHERE kind = 'request'
                )::text AS request,
                count(*) FILTER (
                  WHERE kind = 'audit'
                )::text AS audit,
                count(*) FILTER (
                  WHERE kind = 'outbox'
                )::text AS outbox
              FROM transition_effect
            `);
            return {
              request: Number(
                result.rows[0]?.request ?? 0,
              ),
              audit: Number(
                result.rows[0]?.audit ?? 0,
              ),
              outbox: Number(
                result.rows[0]?.outbox ?? 0,
              ),
            };
          },
        );
      };
      const law = atomic({
        id: 'postgres.live-transition-rolls-back-together',
        given: { transitionId: 1 },
        failAt: [
          'transition.after-request',
          'transition.after-audit',
        ],
        async reset(world) {
          const database =
            currentPostgresDatabase<DisposableDatabase>();
          await withPostgresClient(
            database.connectionString,
            client =>
              client
                .query('TRUNCATE transition_effect')
                .then(() => undefined),
          );
          return { ...world };
        },
        async act(world, context) {
          const database =
            currentPostgresDatabase<DisposableDatabase>();
          await withPostgresClient(
            database.connectionString,
            client =>
              withTransaction(
                client,
                async transaction => {
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES ($1, 'request')`,
                    [world.transitionId],
                  );
                  await context.probe.hit(
                    'transition.after-request',
                  );
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES ($1, 'audit')`,
                    [world.transitionId],
                  );
                  await context.probe.hit(
                    'transition.after-audit',
                  );
                  await transaction.query(
                    `INSERT INTO transition_effect
                       (transition_id, kind)
                     VALUES ($1, 'outbox')`,
                    [world.transitionId],
                  );
                },
                {
                  isolation: 'serializable',
                },
              ),
          );
        },
        observe: observeEffects,
        must: allOrNothing({
          effects: ['request', 'audit', 'outbox'],
        }),
      });

      try {
        const result = await runLaw(law, {
          tier,
          runs: 1,
          seed: 7,
          cache: false,
          receipts: false,
        });
        expect(
          result.status,
          result.finding?.receipt.error.message,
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
      const created: DisposableDatabase[] = [];
      const barrier = new ConcurrencyBarrier(2, {
        name: 'live PostgreSQL claim barrier',
        timeoutMs: 5_000,
      });
      const tier = postgres<
        { slug: string },
        DisposableDatabase
      >({
        runs: 1,
        async createDatabase() {
          const database =
            await createDisposableDatabase({
              connectionString: connectionString!,
              prefix: 'rulereplay_live_race_',
            });
          created.push(database);
          return database;
        },
        migrate: database =>
          withPostgresClient(
            database.connectionString,
            client =>
              client
                .query(`
                  CREATE TABLE slug_claim (
                    slug text PRIMARY KEY
                  )
                `)
                .then(() => undefined),
          ),
      });
      const law = race({
        id: 'postgres.live-concurrent-claim-has-one-winner',
        given: { slug: 'critical-link' },
        contenders: {
          count: 2,
          async act(world) {
            const database =
              currentPostgresDatabase<DisposableDatabase>();
            return withPostgresClient(
              database.connectionString,
              async client => {
                await barrier.arrive();
                const result = await client.query<{
                  slug: string;
                }>(
                  `INSERT INTO slug_claim (slug)
                   VALUES ($1)
                   ON CONFLICT DO NOTHING
                   RETURNING slug`,
                  [world.slug],
                );
                return {
                  winner: result.rows.length === 1,
                };
              },
            );
          },
        },
        async observe() {
          const database =
            currentPostgresDatabase<DisposableDatabase>();
          return withPostgresClient(
            database.connectionString,
            async client => {
              const result = await client.query<{
                claims: string;
              }>(
                `SELECT count(*)::text AS claims
                   FROM slug_claim`,
              );
              return {
                claims: Number(
                  result.rows[0]?.claims ?? 0,
                ),
              };
            },
          );
        },
        must: oneWinner({
          claims: 1,
        }),
      });

      try {
        const result = await runLaw(law, {
          tier,
          runs: 1,
          seed: 8,
          cache: false,
          receipts: false,
        });
        expect(
          result.status,
          result.finding?.receipt.error.message,
        ).toBe('passed');
      } finally {
        await Promise.all(
          created.map(database =>
            database.dispose().catch(() => undefined),
          ),
        );
      }
    }, 30_000);

    it('recovers and removes an abandoned template database', async () => {
      const prefix = 'rulereplay_live_cleanup_template_';
      const template = await createDatabaseTemplate({
        connectionString: connectionString!,
        prefix,
        async migrate() {},
      });
      try {
        const removed = await cleanupDisposableDatabases({
          connectionString: connectionString!,
          prefix,
          olderThanMs: 0,
        });
        expect(removed).toContain(template.name);
        await withPostgresClient(
          connectionString!,
          async client => {
            const result = await client.query<{
              exists: boolean;
            }>(
              `SELECT EXISTS (
                 SELECT 1
                   FROM pg_database
                  WHERE datname = $1
               ) AS exists`,
              [template.name],
            );
            expect(result.rows[0]?.exists).toBe(false);
          },
        );
      } finally {
        await template.dispose().catch(() => undefined);
      }
    });

    it('reuses a bounded managed template, clones it safely, and removes its ownership state', async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'rulereplay-live-template-manager-'),
      );
      const manager = new DatabaseTemplateManager({
        directory,
        maxTemplates: 1,
        managerId: 'live-integration-test',
      });
      let first:
        | ManagedDatabaseTemplate
        | undefined;
      let second:
        | ManagedDatabaseTemplate
        | undefined;
      let clone: DisposableDatabase | undefined;
      let templateName: string | undefined;
      let migrationRuns = 0;
      const acquire = () =>
        manager.acquire({
          key: 'live-integration',
          sourceFingerprint: 'postgres-live-test',
          migrationHash: 'live-migration-v1',
          schemaHash: 'live-schema-v1',
          configuration: {
            markerTable: 'managed_template_marker',
          },
          connectionString: connectionString!,
          prefix: 'rulereplay_live_managed_template_',
          async migrate(database) {
            migrationRuns += 1;
            await withPostgresClient(
              database.connectionString,
              client =>
                client
                  .query(`
                    CREATE TABLE managed_template_marker (
                      id integer PRIMARY KEY,
                      value text NOT NULL
                    )
                  `)
                  .then(() => undefined),
            );
          },
        });

      try {
        first = await acquire();
        second = await acquire();
        templateName = first.manifest.databaseName;
        expect(first.reused).toBe(false);
        expect(second.reused).toBe(true);
        expect(migrationRuns).toBe(1);
        clone = await first.clone({
          prefix: 'rulereplay_live_managed_case_',
        });
        await withPostgresClient(
          clone.connectionString,
          async client => {
            await client.query(
              `INSERT INTO managed_template_marker
                 (id, value)
               VALUES ($1, $2)`,
              [1, 'cloned'],
            );
            const result = await client.query<{
              value: string;
            }>(
              `SELECT value
                 FROM managed_template_marker
                WHERE id = $1`,
              [1],
            );
            expect(result.rows).toEqual([
              { value: 'cloned' },
            ]);
          },
        );
      } finally {
        await clone?.dispose().catch(() => undefined);
        await Promise.all([
          first?.release(),
          second?.release(),
        ]);
        await manager.dispose();
      }

      expect(templateName).toBeDefined();
      await withPostgresClient(
        connectionString!,
        async client => {
          const result = await client.query<{
            exists: boolean;
          }>(
            `SELECT EXISTS (
               SELECT 1
                 FROM pg_database
                WHERE datname = $1
             ) AS exists`,
            [templateName],
          );
          expect(result.rows[0]?.exists).toBe(false);
        },
      );
    });
  },
);
