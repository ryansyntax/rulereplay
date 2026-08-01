import {
  createHash,
} from 'node:crypto';
import {
  readdir,
  readFile,
} from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {
  RuleReplayConfigurationError,
  contentHash,
} from '@rulereplay/core';
import type {
  RunContext,
} from '@rulereplay/core';
import {
  withPostgresClient,
} from './client.js';
import { assertSafeIdentifier, quoteIdentifier } from './identifiers.js';
import type {
  AutomaticMigrationProofOptions,
  PostgresClient,
} from './types.js';

export interface MigrationVerification {
  current: boolean;
  repository: readonly string[];
  database: readonly string[];
  missing: readonly string[];
  unexpected: readonly string[];
  repositoryHash: string;
  databaseHash: string;
}

const normalizedMigrationIds = (
  values: readonly string[],
): string[] =>
  [...new Set(values.map(value => value.trim()).filter(Boolean))].sort();

export const verifyMigrationState = (input: {
  repository: readonly string[];
  database: readonly string[];
}): MigrationVerification => {
  const repository = normalizedMigrationIds(input.repository);
  const database = normalizedMigrationIds(input.database);
  const repositorySet = new Set(repository);
  const databaseSet = new Set(database);
  const missing = repository.filter(item => !databaseSet.has(item));
  const unexpected = database.filter(item => !repositorySet.has(item));
  return {
    current: missing.length === 0 && unexpected.length === 0,
    repository,
    database,
    missing,
    unexpected,
    repositoryHash: contentHash(repository),
    databaseHash: contentHash(database),
  };
};

export const assertMigrationsCurrent = (
  verification: MigrationVerification,
): void => {
  if (verification.current) return;
  const details = [
    `Repository migrations: ${verification.repository.length}`,
    `Database migrations: ${verification.database.length}`,
    verification.missing.length > 0
      ? `Missing in database: ${verification.missing.join(', ')}`
      : '',
    verification.unexpected.length > 0
      ? `Unexpected in database: ${verification.unexpected.join(', ')}`
      : '',
    'PostgreSQL tier refused because the schema is stale.',
  ].filter(Boolean);
  throw new RuleReplayConfigurationError(details.join('\n'));
};

export interface LoadDatabaseMigrationsOptions {
  table?: string;
  idColumn?: string;
  completedColumn?: string | false;
}

export interface LoadDatabaseMigrationRecordsOptions
  extends LoadDatabaseMigrationsOptions {
  checksumColumn?: string | false;
  rolledBackColumn?: string | false;
}

export interface DatabaseMigrationRecord {
  id: string;
  checksum?: string;
}

export const loadDatabaseMigrationRecords = async (
  client: PostgresClient,
  options: LoadDatabaseMigrationRecordsOptions = {},
): Promise<DatabaseMigrationRecord[]> => {
  const table = assertSafeIdentifier(
    options.table ?? '_prisma_migrations',
    'Migration table',
  );
  const idColumn = assertSafeIdentifier(
    options.idColumn ?? 'migration_name',
    'Migration id column',
  );
  const completedColumn =
    options.completedColumn === false
      ? undefined
      : assertSafeIdentifier(
          options.completedColumn ?? 'finished_at',
          'Migration completion column',
        );
  const checksumColumn =
    options.checksumColumn === false ||
    options.checksumColumn === undefined
      ? undefined
      : assertSafeIdentifier(
          options.checksumColumn,
          'Migration checksum column',
        );
  const rolledBackColumn =
    options.rolledBackColumn === false ||
    options.rolledBackColumn === undefined
      ? undefined
      : assertSafeIdentifier(
          options.rolledBackColumn,
          'Migration rollback column',
        );
  const conditions = [
    completedColumn
      ? `${quoteIdentifier(completedColumn)} IS NOT NULL`
      : '',
    rolledBackColumn
      ? `${quoteIdentifier(rolledBackColumn)} IS NULL`
      : '',
  ].filter(Boolean);
  const result = await client.query<{
    migration_id: string;
    migration_checksum: string | null;
  }>(
    `SELECT ${quoteIdentifier(idColumn)}::text AS migration_id,
            ${
              checksumColumn
                ? `${quoteIdentifier(checksumColumn)}::text`
                : 'NULL::text'
            } AS migration_checksum
       FROM ${quoteIdentifier(table)}
       ${
         conditions.length > 0
           ? `WHERE ${conditions.join(' AND ')}`
           : ''
       }
      ORDER BY ${quoteIdentifier(idColumn)}`,
  );
  return result.rows.map(row => ({
    id: row.migration_id,
    ...(typeof row.migration_checksum === 'string'
      ? { checksum: row.migration_checksum }
      : {}),
  }));
};

export const loadDatabaseMigrations = async (
  client: PostgresClient,
  options: LoadDatabaseMigrationsOptions = {},
): Promise<string[]> => {
  const records = await loadDatabaseMigrationRecords(
    client,
    options,
  );
  return records.map(record => record.id);
};

const walkFiles = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const output: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      output.push(...(await walkFiles(path)));
    } else if (entry.isFile()) {
      output.push(path);
    }
  }
  return output;
};

export interface MigrationManifest {
  directory: string;
  ids: readonly string[];
  hash: string;
  files: readonly {
    id: string;
    path: string;
    hash: string;
  }[];
}

export const readMigrationManifest = async (
  directory: string,
  options: {
    fileName?: string;
  } = {},
): Promise<MigrationManifest> => {
  const root = resolve(directory);
  const fileName = options.fileName ?? 'migration.sql';
  const paths = (await walkFiles(root))
    .filter(path => path.endsWith(`/${fileName}`))
    .sort();
  const files = await Promise.all(
    paths.map(async path => {
      const id = relative(root, path).split(/[\\/]/)[0];
      if (!id) {
        throw new RuleReplayConfigurationError(
          `Could not derive a migration id for ${path}.`,
        );
      }
      return {
        id,
        path,
        hash: createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      };
    }),
  );
  const duplicate = files
    .map(file => file.id)
    .find(
      (id, index, ids) => ids.indexOf(id) !== index,
    );
  if (duplicate) {
    throw new RuleReplayConfigurationError(
      `Migration directory "${root}" contains multiple "${fileName}" files for id "${duplicate}".`,
    );
  }
  const ids = normalizedMigrationIds(files.map(file => file.id));
  return {
    directory: root,
    ids,
    files,
    hash: contentHash(files.map(({ id, hash }) => ({ id, hash }))),
  };
};

export interface MigrationChecksumMismatch {
  id: string;
  repositoryChecksum: string;
  databaseChecksum?: string;
}

export interface AuthoritativeMigrationProof {
  current: boolean;
  repository: MigrationManifest;
  database: readonly DatabaseMigrationRecord[];
  missing: readonly string[];
  unexpected: readonly string[];
  duplicateDatabaseIds: readonly string[];
  checksumMismatches: readonly MigrationChecksumMismatch[];
  repositoryHash: string;
  databaseHash: string;
  checksumsVerified: boolean;
}

type MigrationProofQueryOptions = Pick<
  AutomaticMigrationProofOptions<unknown>,
  | 'table'
  | 'idColumn'
  | 'completedColumn'
  | 'rolledBackColumn'
  | 'checksumColumn'
  | 'requireChecksums'
>;

const normalizedRecord = (
  record: DatabaseMigrationRecord,
): DatabaseMigrationRecord => ({
  id: record.id.trim(),
  ...(record.checksum?.trim()
    ? { checksum: record.checksum.trim().toLowerCase() }
    : {}),
});

export const verifyAuthoritativeMigrations = async (
  client: PostgresClient,
  repository: MigrationManifest,
  options: MigrationProofQueryOptions = {},
): Promise<AuthoritativeMigrationProof> => {
  const checksumColumn =
    options.checksumColumn === undefined
      ? 'checksum'
      : options.checksumColumn;
  const requireChecksums =
    options.requireChecksums ?? true;
  if (requireChecksums && checksumColumn === false) {
    throw new RuleReplayConfigurationError(
      'Authoritative migration proof cannot require checksums when checksumColumn is disabled.',
    );
  }
  const records = (
    await loadDatabaseMigrationRecords(client, {
      table: options.table,
      idColumn: options.idColumn,
      completedColumn:
        options.completedColumn === undefined
          ? 'finished_at'
          : options.completedColumn,
      rolledBackColumn:
        options.rolledBackColumn === undefined
          ? 'rolled_back_at'
          : options.rolledBackColumn,
      checksumColumn,
    })
  )
    .map(normalizedRecord)
    .filter(record => record.id.length > 0)
    .sort((left, right) => left.id.localeCompare(right.id));
  const duplicateDatabaseIds = [
    ...new Set(
      records
        .map(record => record.id)
        .filter(
          (id, index, ids) => ids.indexOf(id) !== index,
        ),
    ),
  ].sort();
  const state = verifyMigrationState({
    repository: repository.ids,
    database: records.map(record => record.id),
  });
  const databaseById = new Map(
    records.map(record => [record.id, record] as const),
  );
  const checksumMismatches = requireChecksums
    ? repository.files.flatMap(file => {
        const database = databaseById.get(file.id);
        if (!database) return [];
        return database.checksum === file.hash
          ? []
          : [
              {
                id: file.id,
                repositoryChecksum: file.hash,
                ...(database.checksum
                  ? {
                      databaseChecksum:
                        database.checksum,
                    }
                  : {}),
              },
            ];
      })
    : [];
  return {
    current:
      state.current &&
      duplicateDatabaseIds.length === 0 &&
      checksumMismatches.length === 0,
    repository,
    database: records,
    missing: state.missing,
    unexpected: state.unexpected,
    duplicateDatabaseIds,
    checksumMismatches,
    repositoryHash: repository.hash,
    databaseHash: contentHash(
      records.map(record => ({
        id: record.id,
        checksum: record.checksum,
      })),
    ),
    checksumsVerified: requireChecksums,
  };
};

export const assertAuthoritativeMigrationProof = (
  proof: AuthoritativeMigrationProof,
): void => {
  if (proof.current) return;
  const details = [
    `Repository migrations: ${proof.repository.ids.length}`,
    `Database migrations: ${proof.database.length}`,
    proof.missing.length > 0
      ? `Missing in database: ${proof.missing.join(', ')}`
      : '',
    proof.unexpected.length > 0
      ? `Unexpected in database: ${proof.unexpected.join(', ')}`
      : '',
    proof.duplicateDatabaseIds.length > 0
      ? `Duplicate database migrations: ${proof.duplicateDatabaseIds.join(', ')}`
      : '',
    proof.checksumMismatches.length > 0
      ? `Checksum mismatches: ${proof.checksumMismatches
          .map(mismatch => mismatch.id)
          .join(', ')}`
      : '',
    'PostgreSQL tier refused because authoritative migration proof failed.',
  ].filter(Boolean);
  throw new RuleReplayConfigurationError(details.join('\n'));
};

const databaseConnectionString = async <TDatabase>(
  database: TDatabase,
  options: AutomaticMigrationProofOptions<TDatabase>,
  context: RunContext,
): Promise<string> => {
  const configured = options.connectionString;
  const connectionString =
    typeof configured === 'function'
      ? await configured(database, context)
      : configured ??
        (database &&
        typeof database === 'object' &&
        'connectionString' in database
          ? (database as { connectionString?: unknown })
              .connectionString
          : undefined);
  if (
    typeof connectionString !== 'string' ||
    !connectionString.trim()
  ) {
    throw new RuleReplayConfigurationError(
      'Automatic migration proof requires a database connectionString or migrationProof.connectionString resolver.',
    );
  }
  return connectionString;
};

export const proveDatabaseMigrations = async <TDatabase>(
  database: TDatabase,
  context: RunContext,
  options: AutomaticMigrationProofOptions<TDatabase>,
): Promise<AuthoritativeMigrationProof> => {
  const repository = await readMigrationManifest(
    options.directory,
    {
      ...(options.fileName
        ? { fileName: options.fileName }
        : {}),
    },
  );
  const connectionString = await databaseConnectionString(
    database,
    options,
    context,
  );
  return withPostgresClient(
    connectionString,
    client =>
      verifyAuthoritativeMigrations(client, repository, {
        table: options.table,
        idColumn: options.idColumn,
        completedColumn: options.completedColumn,
        rolledBackColumn: options.rolledBackColumn,
        checksumColumn: options.checksumColumn,
        requireChecksums: options.requireChecksums,
      }),
    options.clientFactory,
  );
};

export const verifyDatabaseMigrations = async (
  client: PostgresClient,
  repository: readonly string[] | MigrationManifest,
  options: LoadDatabaseMigrationsOptions = {},
): Promise<MigrationVerification> => {
  const database = await loadDatabaseMigrations(client, options);
  return verifyMigrationState({
    repository:
      'ids' in repository ? repository.ids : repository,
    database,
  });
};
