import {
  createHash,
} from 'node:crypto';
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
  createDeterministicCache,
  invariant,
  MemoryCache,
  runLaw,
  runLaws,
} from '@rulereplay/core';
import {
  advisoryLockKey,
  assertAuthoritativeMigrationProof,
  assertMigrationsCurrent,
  cleanupDisposableDatabases,
  DatabaseTemplateManager,
  createDisposableDatabase,
  currentPostgresDatabase,
  databaseUrlWithName,
  disposableDatabaseName,
  postgres,
  inspectRetainedDatabase,
  readDatabaseTemplateManifest,
  readPostgresInspectionManifest,
  readMigrationManifest,
  verifyAuthoritativeMigrations,
  verifyMigrationState,
  withAdvisoryLock,
  withTransaction,
} from '@rulereplay/postgres';
import type {
  PostgresClient,
  PostgresClientFactory,
  QueryResultLike,
} from '@rulereplay/postgres';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

interface QueryCall {
  text: string;
  values?: readonly unknown[];
}

const fakeFactory = (
  respond?: (
    call: QueryCall,
  ) => QueryResultLike<Record<string, unknown>>,
): {
  factory: PostgresClientFactory;
  calls: QueryCall[];
  ends: ReturnType<typeof vi.fn>;
} => {
  const calls: QueryCall[] = [];
  const ends = vi.fn(async () => undefined);
  const factory: PostgresClientFactory = async () => ({
    async query<TRow extends Record<string, unknown>>(
      text: string,
      values?: readonly unknown[],
    ): Promise<QueryResultLike<TRow>> {
      const call = {
        text,
        ...(values ? { values } : {}),
      };
      calls.push(call);
      return (respond?.(call) ?? {
        rows: [],
        rowCount: 0,
      }) as QueryResultLike<TRow>;
    },
    end: ends,
  });
  return { factory, calls, ends };
};

beforeEach(() => {
  clearRegistry();
});

describe('disposable PostgreSQL lifecycle', () => {
  it('creates an isolated database and disposes it idempotently', async () => {
    const fake = fakeFactory();
    const database = await createDisposableDatabase({
      connectionString:
        'postgresql://tester:secret@localhost:5432/postgres',
      name: 'rulereplay_case_1',
      template: 'rulereplay_template',
      clientFactory: fake.factory,
    });

    expect(database.name).toBe('rulereplay_case_1');
    expect(database.connectionString).toBe(
      'postgresql://tester:secret@localhost:5432/rulereplay_case_1',
    );
    expect(fake.calls[0]?.text).toContain(
      'CREATE DATABASE "rulereplay_case_1" WITH TEMPLATE "rulereplay_template"',
    );

    await Promise.all([database.dispose(), database.dispose()]);
    expect(
      fake.calls.some(call =>
        call.text.includes(
          'DROP DATABASE IF EXISTS "rulereplay_case_1"',
        ),
      ),
    ).toBe(true);
    expect(fake.ends).toHaveBeenCalledTimes(2);
  });

  it('generates safe names and changes only the database URL path', () => {
    expect(
      disposableDatabaseName({
        prefix: 'RuleReplay test',
        now: 1_700_000_000_000,
        processId: 12,
        random: 'abcd',
      }),
    ).toMatch(/^rulereplay_test_[a-z0-9]+_c_abcd$/);
    expect(
      databaseUrlWithName(
        'postgres://user:pass@db.example/base?sslmode=require',
        'rulereplay_case',
      ),
    ).toBe(
      'postgres://user:pass@db.example/rulereplay_case?sslmode=require',
    );
  });

  it('cleans only matching databases old enough to be abandoned', async () => {
    const old = disposableDatabaseName({
      prefix: 'rulereplay_',
      now: 1_000,
      processId: 1,
      random: 'old',
    });
    const recent = disposableDatabaseName({
      prefix: 'rulereplay_',
      now: 9_500,
      processId: 1,
      random: 'new',
    });
    const fake = fakeFactory(call => {
      if (call.text.includes('datistemplate')) {
        return {
          rows: [
            {
              datistemplate: false,
              datallowconn: true,
            },
          ],
        };
      }
      return call.text.includes('FROM pg_database')
        ? {
            rows: [
              { datname: old },
              { datname: recent },
              { datname: 'production' },
            ],
          }
        : { rows: [] };
    });
    const removed = await cleanupDisposableDatabases({
      connectionString:
        'postgresql://tester@localhost/postgres',
      prefix: 'rulereplay_',
      olderThanMs: 5_000,
      now: 10_000,
      clientFactory: fake.factory,
    });
    expect(removed).toEqual([old]);
    expect(
      fake.calls.some(call =>
        call.text.includes('DROP DATABASE') &&
        call.text.includes(recent),
      ),
    ).toBe(false);
  });

  it('recovers abandoned template databases and parses their creation time safely', async () => {
    const abandonedTemplate = disposableDatabaseName({
      prefix: 'rulereplay_template_',
      now: 1_000,
      processId: 1,
      random: 'old',
    });
    const fake = fakeFactory(call => {
      if (call.text.includes('datistemplate')) {
        return {
          rows: [
            {
              datistemplate: true,
              datallowconn: false,
            },
          ],
        };
      }
      if (call.text.includes('FROM pg_database')) {
        return {
          rows: [{ datname: abandonedTemplate }],
        };
      }
      return { rows: [] };
    });
    const removed = await cleanupDisposableDatabases({
      connectionString:
        'postgresql://tester@localhost/postgres',
      prefix: 'rulereplay_',
      olderThanMs: 5_000,
      now: 10_000,
      clientFactory: fake.factory,
    });

    expect(removed).toEqual([abandonedTemplate]);
    const statements = fake.calls.map(call => call.text);
    const recoverIndex = statements.findIndex(statement =>
      statement.includes(
        'WITH IS_TEMPLATE false ALLOW_CONNECTIONS true',
      ),
    );
    const dropIndex = statements.findIndex(statement =>
      statement.includes('DROP DATABASE'),
    );
    expect(recoverIndex).toBeGreaterThan(-1);
    expect(dropIndex).toBeGreaterThan(recoverIndex);
  });

  it('uses a conservative cleanup age and rejects invalid ages', async () => {
    const recent = disposableDatabaseName({
      prefix: 'rulereplay_',
      now: 9_500,
      processId: 1,
      random: 'new',
    });
    const fake = fakeFactory(call =>
      call.text.includes('FROM pg_database')
        ? { rows: [{ datname: recent }] }
        : { rows: [] },
    );
    await expect(
      cleanupDisposableDatabases({
        connectionString:
          'postgresql://tester@localhost/postgres',
        prefix: 'rulereplay_',
        olderThanMs: -1,
        now: 10_000,
        clientFactory: fake.factory,
      }),
    ).rejects.toThrow(/non-negative finite number/);
    const removed = await cleanupDisposableDatabases({
      connectionString:
        'postgresql://tester@localhost/postgres',
      prefix: 'rulereplay_',
      now: 10_000,
      clientFactory: fake.factory,
    });
    expect(removed).toEqual([]);
  });
});

describe('managed PostgreSQL templates', () => {
  const templateAwareFactory = () =>
    fakeFactory(call =>
      call.text.includes('SELECT datistemplate')
        ? {
            rows: [
              {
                datistemplate: true,
                datallowconn: false,
              },
            ],
          }
        : { rows: [] },
    );

  const templateOptions = (
    factory: PostgresClientFactory,
    migrate: (
      database: {
        name: string;
      },
    ) => Promise<void>,
    overrides: Partial<{
      key: string;
      sourceFingerprint: string;
      migrationHash: string;
      schemaHash: string;
      configuration: unknown;
    }> = {},
  ) => ({
    key: overrides.key ?? 'supplier-assurance',
    sourceFingerprint:
      overrides.sourceFingerprint ?? 'postgres-local',
    migrationHash:
      overrides.migrationHash ?? 'migration-v1',
    schemaHash: overrides.schemaHash ?? 'schema-v1',
    configuration:
      overrides.configuration ?? { extensions: ['citext'] },
    connectionString:
      'postgresql://tester:secret@localhost/postgres',
    clientFactory: factory,
    migrate,
  });

  it('serializes reuse, keeps private credential-free manifests, and coherently caches lifecycle state', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-template-manager-'),
    );
    const fake = templateAwareFactory();
    const migrate = vi.fn(async () => undefined);
    const cache = createDeterministicCache(
      new MemoryCache(),
      {
        packageVersion: '0.1.0',
        configuration: { failClosed: true },
      },
    );
    const manager = new DatabaseTemplateManager({
      directory,
      cache,
      managerId: 'unit-test-manager',
      now: () =>
        new Date('2026-07-26T00:00:00.000Z'),
    });

    const [first, second] = await Promise.all([
      manager.acquire(
        templateOptions(fake.factory, migrate, {
          configuration: {
            databasePassword: 'never-write-this',
          },
        }),
      ),
      manager.acquire(
        templateOptions(fake.factory, migrate, {
          configuration: {
            databasePassword: 'never-write-this',
          },
        }),
      ),
    ]);

    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(migrate).toHaveBeenCalledOnce();
    expect(first.manifestPath).toBe(
      second.manifestPath,
    );
    expect(manager.manifests()).toEqual([
      first.manifest,
    ]);
    expect(
      (await stat(directory)).mode & 0o777,
    ).toBe(0o700);
    expect(
      (await stat(first.manifestPath)).mode & 0o777,
    ).toBe(0o600);
    const body = await readFile(
      first.manifestPath,
      'utf8',
    );
    expect(body).not.toContain('postgresql://');
    expect(body).not.toContain('secret');
    expect(body).not.toContain('never-write-this');
    expect(
      await readDatabaseTemplateManifest(
        first.manifestPath,
      ),
    ).toEqual(first.manifest);
    expect(
      await cache.templateState.get({
        sourceFingerprint:
          first.manifest.sourceFingerprint,
        templateFingerprint:
          first.manifest.fingerprint,
      }),
    ).toEqual(
      expect.objectContaining({
        templateName: first.manifest.databaseName,
        migrationHash: 'migration-v1',
        schemaHash: 'schema-v1',
      }),
    );

    const clone = await first.clone({
      prefix: 'rulereplay_managed_case_',
    });
    expect(
      fake.calls.some(
        call =>
          call.text.includes('CREATE DATABASE') &&
          call.text.includes(
            `TEMPLATE "${first.manifest.databaseName}"`,
          ),
      ),
    ).toBe(true);
    await clone.dispose();
    await Promise.all([
      first.release(),
      first.release(),
      second.release(),
    ]);
    await expect(first.clone()).rejects.toThrow(
      /has been released/,
    );
    await manager.dispose();

    expect(manager.manifests()).toEqual([]);
    expect(
      await cache.templateState.get({
        sourceFingerprint:
          first.manifest.sourceFingerprint,
        templateFingerprint:
          first.manifest.fingerprint,
      }),
    ).toBeUndefined();
    await expect(
      readFile(first.manifestPath, 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      manager.acquire(
        templateOptions(fake.factory, migrate),
      ),
    ).rejects.toThrow(/disposed/);
  });

  it('blocks invalidation while leased and rebuilds when its proof inputs change', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-template-invalidation-'),
    );
    const fake = templateAwareFactory();
    const migrate = vi.fn(async () => undefined);
    const manager = new DatabaseTemplateManager({
      directory,
      managerId: 'invalidation-test',
    });
    const first = await manager.acquire(
      templateOptions(fake.factory, migrate),
    );

    await expect(
      manager.acquire(
        templateOptions(fake.factory, migrate, {
          migrationHash: 'migration-v2',
        }),
      ),
    ).rejects.toThrow(/while 1 lease/);
    await expect(
      manager.invalidate(first.manifest.key),
    ).rejects.toThrow(/while 1 lease/);
    await expect(manager.dispose()).rejects.toThrow(
      /active lease/,
    );

    await first.release();
    const replacement = await manager.acquire(
      templateOptions(fake.factory, migrate, {
        migrationHash: 'migration-v2',
      }),
    );
    expect(replacement.reused).toBe(false);
    expect(replacement.manifest.fingerprint).not.toBe(
      first.manifest.fingerprint,
    );
    expect(replacement.manifest.databaseName).not.toBe(
      first.manifest.databaseName,
    );
    expect(migrate).toHaveBeenCalledTimes(2);
    await expect(
      readFile(first.manifestPath, 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });

    await replacement.release();
    await manager.dispose();
  });

  it('enforces its ownership bound and evicts only unleased templates', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-template-bound-'),
    );
    const fake = templateAwareFactory();
    const migrate = vi.fn(async () => undefined);
    const manager = new DatabaseTemplateManager({
      directory,
      maxTemplates: 1,
      managerId: 'bound-test',
    });
    const first = await manager.acquire(
      templateOptions(fake.factory, migrate, {
        key: 'first',
      }),
    );

    await expect(
      manager.acquire(
        templateOptions(fake.factory, migrate, {
          key: 'second',
        }),
      ),
    ).rejects.toThrow(/every template is leased/);
    await first.release();
    const second = await manager.acquire(
      templateOptions(fake.factory, migrate, {
        key: 'second',
      }),
    );

    expect(manager.manifests()).toEqual([
      second.manifest,
    ]);
    await expect(
      readFile(first.manifestPath, 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await second.release();
    await manager.dispose();
  });

  it('prunes expired unleased templates and rejects tampered manifests', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-template-expiry-'),
    );
    const fake = templateAwareFactory();
    const migrate = vi.fn(async () => undefined);
    let now = new Date(
      '2026-07-26T00:00:00.000Z',
    );
    const manager = new DatabaseTemplateManager({
      directory,
      maxAgeMs: 100,
      managerId: 'expiry-test',
      now: () => now,
    });
    const lease = await manager.acquire(
      templateOptions(fake.factory, migrate),
    );
    const valid = JSON.parse(
      await readFile(lease.manifestPath, 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      lease.manifestPath,
      JSON.stringify({
        ...valid,
        connectionString:
          'postgresql://user:password@production/main',
      }),
    );
    await expect(
      readDatabaseTemplateManifest(
        lease.manifestPath,
      ),
    ).rejects.toThrow(/unexpected field/);
    await lease.release();
    now = new Date('2026-07-26T00:00:00.101Z');

    await expect(manager.pruneExpired()).resolves.toEqual([
      lease.manifest.id,
    ]);
    expect(manager.manifests()).toEqual([]);
    await manager.dispose();
  });

  it('rejects credential-bearing identities before creating a database', async () => {
    const fake = templateAwareFactory();
    const migrate = vi.fn(async () => undefined);
    const manager = new DatabaseTemplateManager({
      managerId: 'identity-test',
    });

    await expect(
      manager.acquire(
        templateOptions(fake.factory, migrate, {
          sourceFingerprint:
            'postgresql://user:password@host/database',
        }),
      ),
    ).rejects.toThrow(/credential-free identity/);
    expect(migrate).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
    await manager.dispose();
  });
});

describe('migration proof', () => {
  it('fails closed when the real schema is stale', () => {
    const verification = verifyMigrationState({
      repository: ['001_init', '002_outbox'],
      database: ['001_init'],
    });
    expect(verification.current).toBe(false);
    expect(verification.missing).toEqual(['002_outbox']);
    expect(() =>
      assertMigrationsCurrent(verification),
    ).toThrow(/PostgreSQL tier refused/);
  });

  it('hashes migration content as well as migration ids', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await mkdir(join(directory, '002_outbox'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE example(id int);',
    );
    await writeFile(
      join(directory, '002_outbox', 'migration.sql'),
      'CREATE TABLE outbox(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    expect(manifest.ids).toEqual(['001_init', '002_outbox']);
    expect(manifest.files).toHaveLength(2);
    expect(manifest.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(manifest.files[0]?.hash).toBe(
      createHash('sha256')
        .update('CREATE TABLE example(id int);')
        .digest('hex'),
    );
  });

  it('proves ids, source checksums, completion, and rollback state from repository and database', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-authoritative-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    const fake = fakeFactory(() => ({
      rows: [
        {
          migration_id: '001_init',
          migration_checksum: manifest.files[0]!.hash,
        },
      ],
    }));
    const client = await fake.factory('postgres://unused');
    const proof = await verifyAuthoritativeMigrations(
      client,
      manifest,
    );

    expect(proof).toEqual(
      expect.objectContaining({
        current: true,
        missing: [],
        unexpected: [],
        duplicateDatabaseIds: [],
        checksumMismatches: [],
        repositoryHash: manifest.hash,
        checksumsVerified: true,
      }),
    );
    expect(fake.calls[0]?.text).toContain(
      '"finished_at" IS NOT NULL',
    );
    expect(fake.calls[0]?.text).toContain(
      '"rolled_back_at" IS NULL',
    );
    expect(fake.calls[0]?.text).toContain('"checksum"::text');
    await client.end();
  });

  it('fails authoritative proof on checksum drift, duplicates, and invalid checksum policy', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-drifted-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    const fake = fakeFactory(() => ({
      rows: [
        {
          migration_id: '001_init',
          migration_checksum: 'drifted',
        },
        {
          migration_id: '001_init',
          migration_checksum: 'drifted',
        },
      ],
    }));
    const client = await fake.factory('postgres://unused');
    const proof = await verifyAuthoritativeMigrations(
      client,
      manifest,
    );
    expect(proof.current).toBe(false);
    expect(proof.duplicateDatabaseIds).toEqual([
      '001_init',
    ]);
    expect(proof.checksumMismatches).toEqual([
      expect.objectContaining({
        id: '001_init',
        databaseChecksum: 'drifted',
      }),
    ]);
    expect(() =>
      assertAuthoritativeMigrationProof(proof),
    ).toThrow(/Checksum mismatches: 001_init/);
    await expect(
      verifyAuthoritativeMigrations(client, manifest, {
        checksumColumn: false,
      }),
    ).rejects.toThrow(/cannot require checksums/);
    await client.end();
  });

  it('supports explicit id-only proof for migration systems without checksums', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-id-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    const fake = fakeFactory(() => ({
      rows: [
        {
          migration_id: '001_init',
          migration_checksum: null,
        },
      ],
    }));
    const client = await fake.factory('postgres://unused');
    const proof = await verifyAuthoritativeMigrations(
      client,
      manifest,
      {
        checksumColumn: false,
        rolledBackColumn: false,
        requireChecksums: false,
      },
    );
    expect(proof.current).toBe(true);
    expect(proof.checksumsVerified).toBe(false);
    await client.end();
  });
});

describe('PostgreSQL execution tier', () => {
  it('retains a failed database behind a private bounded inspection manifest', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-inspections-'),
    );
    const dispose = vi.fn(async () => undefined);
    const tier = postgres({
      async createDatabase() {
        return {
          name: 'rulereplay_failed_inspection',
          connectionString:
            'postgres://secret@localhost/rulereplay_failed_inspection',
          dispose,
        };
      },
      failureInspection: {
        directory,
        retainForMs: 60_000,
        now: () =>
          new Date('2026-07-26T00:00:00.000Z'),
      },
    });
    const law = invariant({
      id: 'postgres.failed-database-is-inspectable',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('durable contradiction');
      },
    });

    const result = await runLaw(law, {
      tier,
      runs: 1,
      seed: 31,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(dispose).not.toHaveBeenCalled();
    const inspection = result.finding?.receipt.environment
      .databaseInspection as {
      manifestPath: string;
      expiresAt: string;
    };
    expect(inspection.expiresAt).toBe(
      '2026-07-26T00:01:00.000Z',
    );
    const manifest = await readPostgresInspectionManifest(
      inspection.manifestPath,
    );
    expect(manifest).toEqual(
      expect.objectContaining({
        version: 1,
        databaseName: 'rulereplay_failed_inspection',
        lawId: law.id,
        seed: 31,
        run: 0,
        retainedAt: '2026-07-26T00:00:00.000Z',
        expiresAt: '2026-07-26T00:01:00.000Z',
      }),
    );
    const body = await readFile(
      inspection.manifestPath,
      'utf8',
    );
    expect(body).not.toContain('postgres://');
    expect(body).not.toContain('durable contradiction');
    expect(
      (await stat(inspection.manifestPath)).mode & 0o777,
    ).toBe(0o600);

    const fake = fakeFactory(() => ({
      rows: [
        {
          datistemplate: false,
          datallowconn: true,
          size_bytes: '4096',
          active_connections: '1',
        },
      ],
    }));
    const inspected = await inspectRetainedDatabase({
      manifest: inspection.manifestPath,
      connectionString:
        'postgres://admin@localhost/postgres',
      clientFactory: fake.factory,
      now: new Date('2026-07-26T00:02:00.000Z'),
    });
    expect(inspected).toEqual(
      expect.objectContaining({
        expired: true,
        database: {
          exists: true,
          isTemplate: false,
          allowsConnections: true,
          sizeBytes: 4096,
          activeConnections: 1,
        },
      }),
    );
    expect(fake.calls[0]?.values).toEqual([
      'rulereplay_failed_inspection',
    ]);
  });

  it('disposes instead of leaking when a failure inspection manifest cannot be written', async () => {
    const dispose = vi.fn(async () => undefined);
    const tier = postgres({
      async createDatabase() {
        return {
          name: 'rulereplay_failed_invalid_retention',
          dispose,
        };
      },
      failureInspection: {
        retainForMs: 0,
      },
    });
    const law = invariant({
      id: 'postgres.invalid-retention-does-not-leak',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('primary contradiction');
      },
    });

    const result = await runLaw(law, {
      tier,
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(dispose).toHaveBeenCalledOnce();
    expect(result.finding?.receipt.error.message).toBe(
      'primary contradiction',
    );
    expect(result.finding?.receipt.error.stack).toContain(
      'Retaining the failed PostgreSQL database for inspection failed',
    );
  });

  it('automatically proves repository and database migrations before seeding without application glue', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-tier-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    const events: string[] = [];
    const fake = fakeFactory(() => {
      events.push('proof');
      return {
        rows: [
          {
            migration_id: '001_init',
            migration_checksum:
              manifest.files[0]!.hash,
          },
        ],
      };
    });
    const database = {
      name: 'rulereplay_automatic_proof',
      connectionString:
        'postgres://local/rulereplay_automatic_proof',
      async dispose() {
        events.push('dispose');
      },
    };
    const tier = postgres<{ value: number }, typeof database>({
      async createDatabase() {
        events.push('create');
        return database;
      },
      async migrate() {
        events.push('migrate');
      },
      migrationProof: {
        directory,
        clientFactory: fake.factory,
      },
      async seed() {
        events.push('seed');
      },
    });
    const law = invariant({
      id: 'postgres.automatic-migration-proof',
      given: { value: 42 },
      run: world => world.value,
      must: ({ result }) => {
        expect(result).toBe(42);
      },
    });

    const result = await runLaw(law, {
      tier,
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('passed');
    expect(events).toEqual([
      'create',
      'migrate',
      'proof',
      'seed',
      'dispose',
    ]);
  });

  it('refuses stale automatic migration proof before seeding and receipts its hashes', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-stale-tier-migrations-'),
    );
    await mkdir(join(directory, '001_init'));
    await writeFile(
      join(directory, '001_init', 'migration.sql'),
      'CREATE TABLE proof(id int);',
    );
    const manifest = await readMigrationManifest(directory);
    const fake = fakeFactory(() => ({ rows: [] }));
    const seed = vi.fn(async () => undefined);
    const dispose = vi.fn(async () => undefined);
    const tier = postgres({
      async createDatabase() {
        return {
          name: 'rulereplay_stale_proof',
          connectionString:
            'postgres://local/rulereplay_stale_proof',
          dispose,
        };
      },
      migrationProof: {
        directory,
        clientFactory: fake.factory,
      },
      seed,
    });
    const law = invariant({
      id: 'postgres.stale-proof-never-seeds',
      given: true,
      run: value => value,
      must: () => undefined,
    });

    const result = await runLaw(law, {
      tier,
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'Missing in database: 001_init',
    );
    expect(seed).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    expect(
      result.finding?.receipt.environment.migrationHash,
    ).toBe(manifest.hash);
    expect(
      result.finding?.receipt.environment.migrationProof,
    ).toEqual(
      expect.objectContaining({
        current: false,
        repositoryMigrations: 1,
        databaseMigrations: 0,
        checksumsVerified: true,
      }),
    );
  });

  it('migrates, verifies, seeds, exposes, observes, and disposes each database', async () => {
    const events: string[] = [];
    const database = {
      name: 'rulereplay_case',
      connectionString: 'postgres://local/rulereplay_case',
      createdAt: new Date(0).toISOString(),
      async dispose() {
        events.push('dispose');
      },
    };
    const tier = postgres<{ value: number }>({
      runs: 1,
      async createDatabase() {
        events.push('create');
        return database;
      },
      async migrate() {
        events.push('migrate');
      },
      async verifyMigrations() {
        events.push('verify');
      },
      async seed(_, world) {
        events.push(`seed:${world.value}`);
      },
      async observe() {
        events.push('observe');
        return { committed: true };
      },
    });
    const law = invariant({
      id: 'postgres.real-database-is-visible',
      given: { value: 42 },
      run: world => ({
        value: world.value,
        database: currentPostgresDatabase<typeof database>().name,
      }),
      must: ({ result }) => {
        expect(result).toEqual({
          value: 42,
          database: 'rulereplay_case',
        });
      },
    });
    const result = await runLaw(law, {
      tier,
      runs: 1,
      seed: 7,
      receipts: false,
      cache: false,
    });
    expect(result.status).toBe('passed');
    expect(events).toEqual([
      'create',
      'migrate',
      'verify',
      'seed:42',
      'observe',
      'dispose',
    ]);
  });

  it('keeps metadata isolated across concurrent failed laws', async () => {
    const tier = postgres<boolean, {
      name: string;
      dispose(): Promise<void>;
    }>({
      async createDatabase({ context }) {
        return {
          name: context.lawId.replaceAll('.', '_'),
          async dispose() {},
        };
      },
      metadata: database => ({
        marker: database?.name,
      }),
    });
    const laws = [
      {
        id: 'postgres.concurrent-metadata-one',
        delay: 20,
      },
      {
        id: 'postgres.concurrent-metadata-two',
        delay: 2,
      },
    ].map(({ id, delay }) =>
      invariant({
        id,
        given: true,
        run: value => value,
        must: async () => {
          await new Promise(resolve =>
            setTimeout(resolve, delay),
          );
          throw new Error(`failure for ${id}`);
        },
      }),
    );
    const results = await runLaws(laws, {
      tier,
      runs: 1,
      seed: 17,
      concurrency: 2,
      cache: false,
      receipts: false,
    });

    for (const result of results) {
      const expected = result.law.id.replaceAll('.', '_');
      expect(
        result.finding?.receipt.environment.databaseName,
      ).toBe(expected);
      expect(
        result.finding?.receipt.environment.marker,
      ).toBe(expected);
    }
  });
});

describe('transaction and concurrency helpers', () => {
  it('rolls back a failed probed transaction', async () => {
    const fake = fakeFactory();
    const client = await fake.factory('postgres://unused');
    await expect(
      withTransaction(
        client,
        async () => {
          throw new Error('write failed');
        },
        {
          isolation: 'serializable',
          readOnly: false,
        },
      ),
    ).rejects.toThrow('write failed');
    expect(fake.calls.map(call => call.text)).toEqual([
      'BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE',
      'ROLLBACK',
    ]);
  });

  it('uses stable signed advisory keys and always unlocks', async () => {
    const key = advisoryLockKey('reminder', {
      supplierId: 'supplier-1',
    });
    expect(key).toBe(
      advisoryLockKey('reminder', {
        supplierId: 'supplier-1',
      }),
    );
    const fake = fakeFactory(call =>
      call.text.includes('pg_advisory_unlock')
        ? { rows: [{ released: true }] }
        : { rows: [] },
    );
    const client: PostgresClient = await fake.factory(
      'postgres://unused',
    );
    await expect(
      withAdvisoryLock(client, key, async () => {
        throw new Error('operation failed');
      }),
    ).rejects.toThrow('operation failed');
    expect(fake.calls.map(call => call.text)).toEqual([
      'SELECT pg_advisory_lock($1::bigint) AS acquired',
      'SELECT pg_advisory_unlock($1::bigint) AS released',
    ]);
  });
});
