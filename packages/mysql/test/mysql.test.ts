import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearRegistry,
  invariant,
  runLaw,
} from '@rulereplay/core';
import {
  assertAuthoritativeMySqlMigrationProof,
  assertAuthoritativeMySqlServerProof,
  assertMySqlStorageEngineProof,
  cleanupDisposableMySqlDatabases,
  createDisposableMySqlDatabase,
  currentMySqlDatabase,
  disposableMySqlDatabaseName,
  inspectRetainedMySqlDatabase,
  mySqlAdvisoryLockName,
  mySqlDatabaseUrlWithName,
  mysql,
  readMySqlInspectionManifest,
  readMySqlMigrationManifest,
  verifyAuthoritativeMySqlMigrations,
  verifyMySqlMigrationState,
  verifyMySqlServer,
  verifyMySqlStorageEngines,
  withMySqlClient,
  withMySqlAdvisoryLock,
  withMySqlTransaction,
} from '@rulereplay/mysql';
import type {
  MySqlClient,
  MySqlClientFactory,
  MySqlQueryResult,
  MySqlValue,
} from '@rulereplay/mysql';
import {
  validateDefaultMySqlConnectionString,
} from '../src/client.js';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

interface QueryCall {
  text: string;
  values?: readonly MySqlValue[];
}

const result = (
  rows: Record<string, unknown>[] = [],
  affectedRows = 0,
): MySqlQueryResult => ({
  rows,
  affectedRows,
  insertId: 0,
  warningStatus: 0,
});

const fakeFactory = (
  respond?: (
    call: QueryCall,
  ) => MySqlQueryResult,
): {
  factory: MySqlClientFactory;
  calls: QueryCall[];
  ends: ReturnType<typeof vi.fn>;
} => {
  const calls: QueryCall[] = [];
  const ends = vi.fn(async () => undefined);
  const factory: MySqlClientFactory = async () => ({
    async query<
      TRow extends Record<string, unknown>,
    >(
      text: string,
      values?: readonly MySqlValue[],
    ): Promise<MySqlQueryResult<TRow>> {
      const call = {
        text,
        ...(values ? { values } : {}),
      };
      calls.push(call);
      return (respond?.(call) ??
        result()) as MySqlQueryResult<TRow>;
    },
    end: ends,
  });
  return { factory, calls, ends };
};

beforeEach(() => {
  clearRegistry();
});

describe('disposable MySQL lifecycle', () => {
  it('rejects driver URL modes that weaken the query-result boundary', () => {
    expect(
      validateDefaultMySqlConnectionString(
        'mysql://localhost/mysql?ssl=true',
      ),
    ).toBe(
      'mysql://localhost/mysql?ssl=true',
    );
    expect(() =>
      validateDefaultMySqlConnectionString(
        'mysql://localhost/mysql?multipleStatements=true',
      ),
    ).toThrow(/refuses connection option/);
    expect(() =>
      validateDefaultMySqlConnectionString(
        'postgresql://localhost/postgres',
      ),
    ).toThrow(/Expected a MySQL connection URL/);
  });

  it('creates a private database and disposes it idempotently', async () => {
    const fake = fakeFactory();
    const database =
      await createDisposableMySqlDatabase({
        connectionString:
          'mysql://tester:secret@localhost:3306/mysql?ssl=true',
        name: 'rulereplay_case_1',
        clientFactory: fake.factory,
      });

    expect(database.name).toBe('rulereplay_case_1');
    expect(database.connectionString).toBe(
      'mysql://tester:secret@localhost:3306/rulereplay_case_1?ssl=true',
    );
    expect(fake.calls[0]?.text).toBe(
      'CREATE DATABASE `rulereplay_case_1` CHARACTER SET utf8mb4',
    );

    await Promise.all([
      database.dispose(),
      database.dispose(),
    ]);
    expect(
      fake.calls.filter(call =>
        call.text.includes('DROP DATABASE'),
      ),
    ).toHaveLength(1);
    expect(fake.ends).toHaveBeenCalledTimes(2);
  });

  it('refuses to create on one MySQL server and execute against another', async () => {
    const fake = fakeFactory();
    await expect(
      createDisposableMySqlDatabase({
        connectionString:
          'mysql://app@database.internal/mysql',
        adminConnectionString:
          'mysql://root@127.0.0.1/mysql',
        clientFactory: fake.factory,
      }),
    ).rejects.toThrow(
      /must identify the same host, port, and socket/,
    );
    expect(fake.calls).toEqual([]);
  });

  it('compensates when connection cleanup fails after database creation', async () => {
    const calls: string[] = [];
    let clients = 0;
    const factory: MySqlClientFactory =
      async () => {
        clients += 1;
        const clientNumber = clients;
        return {
          async query<
            TRow extends Record<string, unknown>,
          >(
            text: string,
          ): Promise<MySqlQueryResult<TRow>> {
            calls.push(text);
            return result() as MySqlQueryResult<TRow>;
          },
          async end() {
            if (clientNumber === 1) {
              throw new Error(
                'admin connection close failed',
              );
            }
          },
        };
      };

    await expect(
      createDisposableMySqlDatabase({
        connectionString:
          'mysql://root@localhost/mysql',
        name: 'rulereplay_compensated',
        clientFactory: factory,
      }),
    ).rejects.toThrow(
      'admin connection close failed',
    );
    expect(calls).toEqual([
      'CREATE DATABASE `rulereplay_compensated` CHARACTER SET utf8mb4',
      'DROP DATABASE IF EXISTS `rulereplay_compensated`',
    ]);
  });

  it('generates safe names, changes only the URL path, and rejects identifier injection', () => {
    expect(
      disposableMySqlDatabaseName({
        prefix: 'RuleReplay test',
        now: 1_700_000_000_000,
        processId: 12,
        random: 'abcd',
      }),
    ).toMatch(/^rulereplay_test_[a-z0-9]+_c_abcd$/);
    expect(
      mySqlDatabaseUrlWithName(
        'mysql://user:pass@db.example/base?ssl=true',
        'rulereplay_case',
      ),
    ).toBe(
      'mysql://user:pass@db.example/rulereplay_case?ssl=true',
    );
    expect(() =>
      mySqlDatabaseUrlWithName(
        'mysql://localhost/mysql',
        'safe`; DROP DATABASE production; --',
      ),
    ).toThrow(/is unsafe/);
  });

  it('cleans only matching abandoned databases older than the bound', async () => {
    const old = disposableMySqlDatabaseName({
      prefix: 'rulereplay_',
      now: 1_000,
      processId: 1,
      random: 'old',
    });
    const recent = disposableMySqlDatabaseName({
      prefix: 'rulereplay_',
      now: 9_500,
      processId: 1,
      random: 'new',
    });
    const fake = fakeFactory(call =>
      call.text.includes(
        'information_schema.SCHEMATA',
      )
        ? result([
            { database_name: old },
            { database_name: recent },
          ])
        : result(),
    );

    await expect(
      cleanupDisposableMySqlDatabases({
        connectionString:
          'mysql://tester@localhost/mysql',
        olderThanMs: -1,
        clientFactory: fake.factory,
      }),
    ).rejects.toThrow(/non-negative finite numbers/);
    const removed =
      await cleanupDisposableMySqlDatabases({
        connectionString:
          'mysql://tester@localhost/mysql',
        olderThanMs: 5_000,
        now: 10_000,
        clientFactory: fake.factory,
      });

    expect(removed).toEqual([old]);
    expect(
      fake.calls.some(
        call =>
          call.text.includes('DROP DATABASE') &&
          call.text.includes(recent),
      ),
    ).toBe(false);
  });
});

describe('MySQL migration and storage proof', () => {
  it('attests the server family and allowed release series before authority', async () => {
    const mysqlFake = fakeFactory(() =>
      result([
        {
          version: '8.4.6',
          version_comment:
            'MySQL Community Server - GPL',
        },
      ]),
    );
    const mysqlClient =
      await mysqlFake.factory('mysql://unused');
    const supported = await verifyMySqlServer(
      mysqlClient,
    );
    expect(supported).toEqual(
      expect.objectContaining({
        current: true,
        vendor: 'mysql',
        series: '8.4',
      }),
    );

    const mariaFake = fakeFactory(() =>
      result([
        {
          version: '11.8.2-MariaDB',
          version_comment: 'MariaDB Server',
        },
      ]),
    );
    const mariaClient =
      await mariaFake.factory('mysql://unused');
    const maria = await verifyMySqlServer(
      mariaClient,
    );
    expect(() =>
      assertAuthoritativeMySqlServerProof(maria),
    ).toThrow(/MariaDB.*separate authoritative adapter/);

    const future = await verifyMySqlServer(
      mysqlClient,
      { allowedSeries: ['8.0'] },
    );
    expect(() =>
      assertAuthoritativeMySqlServerProof(future),
    ).toThrow(/Allowed series: 8.0/);
    await mysqlClient.end();
    await mariaClient.end();
  });

  it('fails closed when the live migration set is stale', () => {
    const verification = verifyMySqlMigrationState({
      repository: ['001_init', '002_outbox'],
      database: ['001_init'],
    });
    expect(verification.current).toBe(false);
    expect(verification.missing).toEqual([
      '002_outbox',
    ]);
  });

  it('binds authoritative proof to exact migration bytes and database checksums', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-mysql-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    const source =
      'CREATE TABLE orders(id bigint primary key) ENGINE=InnoDB;';
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      source,
    );
    const manifest =
      await readMySqlMigrationManifest(directory);
    expect(manifest.files[0]?.hash).toBe(
      createHash('sha256')
        .update(source)
        .digest('hex'),
    );
    const fake = fakeFactory(() =>
      result([
        {
          migration_id: '001_init',
          migration_checksum:
            manifest.files[0]?.hash,
        },
      ]),
    );
    const client = await fake.factory(
      'mysql://unused',
    );
    const proof =
      await verifyAuthoritativeMySqlMigrations(
        client,
        manifest,
      );

    expect(proof.current).toBe(true);
    expect(proof.checksumsVerified).toBe(true);
    expect(fake.calls[0]?.text).toContain(
      '`finished_at` IS NOT NULL',
    );
    expect(fake.calls[0]?.text).toContain(
      '`rolled_back_at` IS NULL',
    );
    await client.end();
  });

  it('rejects checksum drift, duplicate migrations, missing tables, and non-InnoDB tables', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-mysql-drift-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest =
      await readMySqlMigrationManifest(directory);
    const migrationFake = fakeFactory(() =>
      result([
        {
          migration_id: '001_init',
          migration_checksum: 'drifted',
        },
        {
          migration_id: '001_init',
          migration_checksum: 'drifted',
        },
      ]),
    );
    const migrationClient =
      await migrationFake.factory('mysql://unused');
    const migrationProof =
      await verifyAuthoritativeMySqlMigrations(
        migrationClient,
        manifest,
      );
    expect(() =>
      assertAuthoritativeMySqlMigrationProof(
        migrationProof,
      ),
    ).toThrow(/Checksum mismatches: 001_init/);

    const engineFake = fakeFactory(() =>
      result([
        { table_name: 'orders', engine: 'InnoDB' },
        { table_name: 'outbox', engine: 'MyISAM' },
      ]),
    );
    const engineClient =
      await engineFake.factory('mysql://unused');
    const engineProof =
      await verifyMySqlStorageEngines(engineClient, {
        databaseName: 'rulereplay_case',
        tables: ['orders', 'outbox', 'audit_log'],
      });
    expect(engineProof.missing).toEqual([
      'audit_log',
    ]);
    expect(() =>
      assertMySqlStorageEngineProof(engineProof),
    ).toThrow(
      /Non-InnoDB tables: outbox \(MYISAM\)/,
    );
    await migrationClient.end();
    await engineClient.end();
  });
});

describe('MySQL execution tier', () => {
  it('migrates, proves InnoDB, seeds, crosses the real boundary, observes, and disposes', async () => {
    const events: string[] = [];
    const fake = fakeFactory(call => {
      if (call.text.includes('VERSION()')) {
        events.push('server-proof');
        return result([
          {
            version: '8.4.6',
            version_comment:
              'MySQL Community Server - GPL',
          },
        ]);
      }
      events.push('storage-proof');
      return call.text.includes(
        'information_schema.TABLES',
      )
        ? result([
            {
              table_name: 'orders',
              engine: 'InnoDB',
            },
          ])
        : result();
    });
    const database = {
      name: 'rulereplay_case',
      connectionString:
        'mysql://local/rulereplay_case',
      async dispose() {
        events.push('dispose');
      },
    };
    const tier = mysql<
      { value: number },
      typeof database
    >({
      runs: 1,
      async createDatabase() {
        events.push('create');
        return database;
      },
      async migrate() {
        events.push('migrate');
      },
      serverProof: {
        clientFactory: fake.factory,
      },
      storageEngineProof: {
        tables: ['orders'],
        clientFactory: fake.factory,
      },
      async verifyMigrations() {
        events.push('verify');
      },
      async seed(_, world) {
        events.push(`seed:${String(world.value)}`);
      },
      async observe() {
        events.push('observe');
        return { committed: true };
      },
    });
    const law = invariant({
      id: 'mysql.real-database-is-visible',
      given: { value: 42 },
      run: world => ({
        value: world.value,
        database:
          currentMySqlDatabase<typeof database>().name,
      }),
      must: ({ result }) => {
        expect(result).toEqual({
          value: 42,
          database: 'rulereplay_case',
        });
      },
    });

    const run = await runLaw(law, {
      tier,
      runs: 1,
      seed: 7,
      receipts: false,
      cache: false,
    });

    expect(run.status).toBe('passed');
    expect(events).toEqual([
      'create',
      'server-proof',
      'migrate',
      'verify',
      'storage-proof',
      'seed:42',
      'observe',
      'dispose',
    ]);
  });

  it('refuses authoritative proof when no MySQL database boundary executes', async () => {
    const dispose = vi.fn(async () => undefined);
    const tier = mysql({
      async createDatabase() {
        return {
          name: 'rulereplay_unused',
          dispose,
        };
      },
      storageEngineProof: false,
      serverProof: false,
    });
    const law = invariant({
      id: 'mysql.requires-real-boundary',
      given: 2,
      run: value => value * 2,
      must: ({ result }) => {
        expect(result).toBe(4);
      },
    });

    const run = await runLaw(law, {
      tier,
      runs: 1,
      seed: 3,
      receipts: false,
      cache: false,
    });

    expect(run.status).toBe('failed');
    expect(run.finding?.receipt.error.message).toContain(
      'did not exercise its database boundary',
    );
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('retains a failed database in a private bounded credential-free manifest', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-mysql-inspection-'),
    );
    const dispose = vi.fn(async () => undefined);
    const tier = mysql({
      async createDatabase() {
        return {
          name: 'rulereplay_failed_mysql',
          connectionString:
            'mysql://user:secret@localhost/rulereplay_failed_mysql',
          dispose,
        };
      },
      storageEngineProof: false,
      serverProof: false,
      failureInspection: {
        directory,
        retainForMs: 60_000,
        now: () =>
          new Date('2026-07-28T00:00:00.000Z'),
      },
    });
    const law = invariant({
      id: 'mysql.failed-database-is-inspectable',
      given: true,
      run: value => {
        currentMySqlDatabase();
        return value;
      },
      must: () => {
        throw new Error('durable contradiction');
      },
    });

    const run = await runLaw(law, {
      tier,
      runs: 1,
      seed: 31,
      cache: false,
      receipts: false,
    });

    expect(run.status).toBe('failed');
    expect(dispose).not.toHaveBeenCalled();
    const inspection = run.finding?.receipt.environment
      .databaseInspection as {
      manifestPath: string;
    };
    const manifest =
      await readMySqlInspectionManifest(
        inspection.manifestPath,
      );
    expect(manifest).toEqual(
      expect.objectContaining({
        databaseName: 'rulereplay_failed_mysql',
        lawId: law.id,
        retainedAt: '2026-07-28T00:00:00.000Z',
        expiresAt: '2026-07-28T00:01:00.000Z',
      }),
    );
    const body = await readFile(
      inspection.manifestPath,
      'utf8',
    );
    expect(body).not.toContain('mysql://');
    expect(body).not.toContain('secret');
    expect(body).not.toContain(
      'durable contradiction',
    );
    expect(
      (await stat(inspection.manifestPath)).mode &
        0o777,
    ).toBe(0o600);

    const fake = fakeFactory(() =>
      result([
        {
          database_name: 'rulereplay_failed_mysql',
          size_bytes: '4096',
          active_connections: '1',
        },
      ]),
    );
    const inspected =
      await inspectRetainedMySqlDatabase({
        manifest: inspection.manifestPath,
        connectionString:
          'mysql://admin@localhost/mysql',
        clientFactory: fake.factory,
        now: new Date(
          '2026-07-28T00:02:00.000Z',
        ),
      });
    expect(inspected).toEqual(
      expect.objectContaining({
        expired: true,
        database: {
          exists: true,
          sizeBytes: 4096,
          activeConnections: 1,
        },
      }),
    );
  });
});

describe('MySQL transaction and lock helpers', () => {
  it('rolls back a failed transaction and preserves rollback failure evidence', async () => {
    const fake = fakeFactory(call => {
      if (call.text === 'ROLLBACK') {
        throw new Error('rollback connection lost');
      }
      return result();
    });
    const client = await fake.factory(
      'mysql://unused',
    );

    await expect(
      withMySqlTransaction(
        client,
        async () => {
          throw new Error('write failed');
        },
        {
          isolation: 'serializable',
          readOnly: false,
        },
      ),
    ).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [
        expect.objectContaining({
          message: 'write failed',
        }),
        expect.objectContaining({
          message: 'rollback connection lost',
        }),
      ],
    });
    expect(fake.calls.map(call => call.text)).toEqual([
      'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE',
      'START TRANSACTION READ WRITE',
      'ROLLBACK',
    ]);
  });

  it('uses stable bounded advisory names and always releases the connection lock', async () => {
    const name = mySqlAdvisoryLockName(
      'reminder',
      { supplierId: 'supplier-1' },
    );
    expect(name).toHaveLength(64);
    expect(name).toBe(
      mySqlAdvisoryLockName('reminder', {
        supplierId: 'supplier-1',
      }),
    );
    const fake = fakeFactory(call =>
      call.text.includes('GET_LOCK')
        ? result([{ acquired: 1 }])
        : result([{ released: 1 }]),
    );
    const client: MySqlClient =
      await fake.factory('mysql://unused');

    await expect(
      withMySqlAdvisoryLock(
        client,
        name,
        async () => {
          throw new Error('operation failed');
        },
      ),
    ).rejects.toThrow('operation failed');
    expect(fake.calls.map(call => call.text)).toEqual([
      'SELECT GET_LOCK(?, ?) AS acquired',
      'SELECT RELEASE_LOCK(?) AS released',
    ]);
  });

  it('does not pretend an after-commit failure was rolled back', async () => {
    const fake = fakeFactory();
    const client = await fake.factory(
      'mysql://unused',
    );
    await expect(
      withMySqlTransaction(
        client,
        async () => 'committed',
        {
          probe: {
            async hit(name) {
              if (name === 'order.after-commit') {
                throw new Error(
                  'provider failed after commit',
                );
              }
            },
          },
          failpointPrefix: 'order',
        },
      ),
    ).rejects.toThrow(
      'provider failed after commit',
    );
    expect(fake.calls.map(call => call.text)).toEqual([
      'START TRANSACTION',
      'COMMIT',
    ]);
  });

  it('retains both operation and connection-close failures', async () => {
    const factory: MySqlClientFactory =
      async () => ({
        async query<
          TRow extends Record<string, unknown>,
        >(): Promise<MySqlQueryResult<TRow>> {
          return result() as MySqlQueryResult<TRow>;
        },
        async end() {
          throw new Error('close failed');
        },
      });
    await expect(
      withMySqlClient(
        'mysql://unused',
        async () => {
          throw new Error('operation failed');
        },
        factory,
      ),
    ).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [
        expect.objectContaining({
          message: 'operation failed',
        }),
        expect.objectContaining({
          message: 'close failed',
        }),
      ],
    });
  });
});
