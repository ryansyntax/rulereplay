import { createHash } from 'node:crypto';
import {
  readdir,
  readFile,
} from 'node:fs/promises';
import {
  basename,
  join,
  relative,
  resolve,
} from 'node:path';
import {
  RuleReplayConfigurationError,
  contentHash,
} from '@rulereplay/core';
import type { RunContext } from '@rulereplay/core';
import {
  withMySqlClient,
} from './client.js';
import {
  assertSafeMySqlIdentifier,
  quoteMySqlIdentifier,
} from './identifiers.js';
import type {
  AutomaticMySqlMigrationProofOptions,
  MySqlClient,
} from './types.js';

export interface MySqlMigrationVerification {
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
  [
    ...new Set(
      values.map(value => value.trim()).filter(Boolean),
    ),
  ].sort();

export const verifyMySqlMigrationState = (input: {
  repository: readonly string[];
  database: readonly string[];
}): MySqlMigrationVerification => {
  const repository = normalizedMigrationIds(
    input.repository,
  );
  const database = normalizedMigrationIds(input.database);
  const repositorySet = new Set(repository);
  const databaseSet = new Set(database);
  const missing = repository.filter(
    item => !databaseSet.has(item),
  );
  const unexpected = database.filter(
    item => !repositorySet.has(item),
  );
  return {
    current:
      missing.length === 0 && unexpected.length === 0,
    repository,
    database,
    missing,
    unexpected,
    repositoryHash: contentHash(repository),
    databaseHash: contentHash(database),
  };
};

export const assertMySqlMigrationsCurrent = (
  verification: MySqlMigrationVerification,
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
    'MySQL tier refused because the schema is stale.',
  ].filter(Boolean);
  throw new RuleReplayConfigurationError(
    details.join('\n'),
  );
};

export interface LoadMySqlDatabaseMigrationsOptions {
  table?: string;
  idColumn?: string;
  completedColumn?: string | false;
}

export interface LoadMySqlDatabaseMigrationRecordsOptions
  extends LoadMySqlDatabaseMigrationsOptions {
  checksumColumn?: string | false;
  rolledBackColumn?: string | false;
}

export interface MySqlDatabaseMigrationRecord {
  id: string;
  checksum?: string;
}

const stringField = (
  row: Record<string, unknown>,
  field: string,
): string | undefined => {
  const value = row[field];
  return typeof value === 'string' ? value : undefined;
};

export const loadMySqlDatabaseMigrationRecords = async (
  client: MySqlClient,
  options: LoadMySqlDatabaseMigrationRecordsOptions = {},
): Promise<MySqlDatabaseMigrationRecord[]> => {
  const table = assertSafeMySqlIdentifier(
    options.table ?? '_prisma_migrations',
    'MySQL migration table',
  );
  const idColumn = assertSafeMySqlIdentifier(
    options.idColumn ?? 'migration_name',
    'MySQL migration id column',
  );
  const completedColumn =
    options.completedColumn === false
      ? undefined
      : assertSafeMySqlIdentifier(
          options.completedColumn ?? 'finished_at',
          'MySQL migration completion column',
        );
  const checksumColumn =
    options.checksumColumn === false ||
    options.checksumColumn === undefined
      ? undefined
      : assertSafeMySqlIdentifier(
          options.checksumColumn,
          'MySQL migration checksum column',
        );
  const rolledBackColumn =
    options.rolledBackColumn === false ||
    options.rolledBackColumn === undefined
      ? undefined
      : assertSafeMySqlIdentifier(
          options.rolledBackColumn,
          'MySQL migration rollback column',
        );
  const conditions = [
    completedColumn
      ? `${quoteMySqlIdentifier(
          completedColumn,
        )} IS NOT NULL`
      : '',
    rolledBackColumn
      ? `${quoteMySqlIdentifier(
          rolledBackColumn,
        )} IS NULL`
      : '',
  ].filter(Boolean);
  const result = await client.query(
    `SELECT CAST(${quoteMySqlIdentifier(
      idColumn,
    )} AS CHAR) AS migration_id,
            ${
              checksumColumn
                ? `CAST(${quoteMySqlIdentifier(
                    checksumColumn,
                  )} AS CHAR)`
                : 'NULL'
            } AS migration_checksum
       FROM ${quoteMySqlIdentifier(table)}
       ${
         conditions.length > 0
           ? `WHERE ${conditions.join(' AND ')}`
           : ''
       }
      ORDER BY ${quoteMySqlIdentifier(idColumn)}`,
  );
  return result.rows.flatMap(row => {
    const id = stringField(row, 'migration_id');
    if (!id) {
      throw new RuleReplayConfigurationError(
        'MySQL migration query returned an invalid migration id.',
      );
    }
    const checksum = stringField(
      row,
      'migration_checksum',
    );
    return [
      {
        id,
        ...(checksum ? { checksum } : {}),
      },
    ];
  });
};

export const loadMySqlDatabaseMigrations = async (
  client: MySqlClient,
  options: LoadMySqlDatabaseMigrationsOptions = {},
): Promise<string[]> =>
  (
    await loadMySqlDatabaseMigrationRecords(
      client,
      options,
    )
  ).map(record => record.id);

const walkFiles = async (
  directory: string,
): Promise<string[]> => {
  const entries = await readdir(directory, {
    withFileTypes: true,
  });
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

export interface MySqlMigrationManifest {
  directory: string;
  ids: readonly string[];
  hash: string;
  files: readonly {
    id: string;
    path: string;
    hash: string;
  }[];
}

export const readMySqlMigrationManifest = async (
  directory: string,
  options: {
    fileName?: string;
  } = {},
): Promise<MySqlMigrationManifest> => {
  const root = resolve(directory);
  const fileName = options.fileName ?? 'migration.sql';
  const paths = (await walkFiles(root))
    .filter(path => basename(path) === fileName)
    .sort();
  const files = await Promise.all(
    paths.map(async path => {
      const id = relative(root, path).split(/[\\/]/)[0];
      if (!id) {
        throw new RuleReplayConfigurationError(
          `Could not derive a MySQL migration id for ${path}.`,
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
      (id, index, ids) =>
        ids.indexOf(id) !== index,
    );
  if (duplicate) {
    throw new RuleReplayConfigurationError(
      `MySQL migration directory "${root}" contains multiple "${fileName}" files for id "${duplicate}".`,
    );
  }
  const ids = normalizedMigrationIds(
    files.map(file => file.id),
  );
  return {
    directory: root,
    ids,
    files,
    hash: contentHash(
      files.map(({ id, hash }) => ({ id, hash })),
    ),
  };
};

export interface MySqlMigrationChecksumMismatch {
  id: string;
  repositoryChecksum: string;
  databaseChecksum?: string;
}

export interface AuthoritativeMySqlMigrationProof {
  current: boolean;
  repository: MySqlMigrationManifest;
  database: readonly MySqlDatabaseMigrationRecord[];
  missing: readonly string[];
  unexpected: readonly string[];
  duplicateDatabaseIds: readonly string[];
  checksumMismatches:
    readonly MySqlMigrationChecksumMismatch[];
  repositoryHash: string;
  databaseHash: string;
  checksumsVerified: boolean;
}

type MigrationProofQueryOptions = Pick<
  AutomaticMySqlMigrationProofOptions<unknown>,
  | 'table'
  | 'idColumn'
  | 'completedColumn'
  | 'rolledBackColumn'
  | 'checksumColumn'
  | 'requireChecksums'
>;

const normalizedRecord = (
  record: MySqlDatabaseMigrationRecord,
): MySqlDatabaseMigrationRecord => ({
  id: record.id.trim(),
  ...(record.checksum?.trim()
    ? {
        checksum: record.checksum
          .trim()
          .toLowerCase(),
      }
    : {}),
});

export const verifyAuthoritativeMySqlMigrations =
  async (
    client: MySqlClient,
    repository: MySqlMigrationManifest,
    options: MigrationProofQueryOptions = {},
  ): Promise<AuthoritativeMySqlMigrationProof> => {
    const checksumColumn =
      options.checksumColumn === undefined
        ? 'checksum'
        : options.checksumColumn;
    const requireChecksums =
      options.requireChecksums ?? true;
    if (
      requireChecksums &&
      checksumColumn === false
    ) {
      throw new RuleReplayConfigurationError(
        'Authoritative MySQL migration proof cannot require checksums when checksumColumn is disabled.',
      );
    }
    const records = (
      await loadMySqlDatabaseMigrationRecords(client, {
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
      .sort((left, right) =>
        left.id.localeCompare(right.id),
      );
    const duplicateDatabaseIds = [
      ...new Set(
        records
          .map(record => record.id)
          .filter(
            (id, index, ids) =>
              ids.indexOf(id) !== index,
          ),
      ),
    ].sort();
    const state = verifyMySqlMigrationState({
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

export const assertAuthoritativeMySqlMigrationProof = (
  proof: AuthoritativeMySqlMigrationProof,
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
    'MySQL tier refused because authoritative migration proof failed.',
  ].filter(Boolean);
  throw new RuleReplayConfigurationError(
    details.join('\n'),
  );
};

const databaseConnectionString = async <TDatabase>(
  database: TDatabase,
  options: AutomaticMySqlMigrationProofOptions<TDatabase>,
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
          ? Reflect.get(database, 'connectionString')
          : undefined);
  if (
    typeof connectionString !== 'string' ||
    !connectionString.trim()
  ) {
    throw new RuleReplayConfigurationError(
      'Automatic MySQL migration proof requires a database connectionString or migrationProof.connectionString resolver.',
    );
  }
  return connectionString;
};

export const proveMySqlDatabaseMigrations = async <
  TDatabase,
>(
  database: TDatabase,
  context: RunContext,
  options: AutomaticMySqlMigrationProofOptions<TDatabase>,
): Promise<AuthoritativeMySqlMigrationProof> => {
  const repository = await readMySqlMigrationManifest(
    options.directory,
    {
      ...(options.fileName
        ? { fileName: options.fileName }
        : {}),
    },
  );
  const connectionString =
    await databaseConnectionString(
      database,
      options,
      context,
    );
  return withMySqlClient(
    connectionString,
    client =>
      verifyAuthoritativeMySqlMigrations(
        client,
        repository,
        {
          table: options.table,
          idColumn: options.idColumn,
          completedColumn: options.completedColumn,
          rolledBackColumn: options.rolledBackColumn,
          checksumColumn: options.checksumColumn,
          requireChecksums: options.requireChecksums,
        },
      ),
    options.clientFactory,
  );
};

export const verifyMySqlDatabaseMigrations = async (
  client: MySqlClient,
  repository:
    | readonly string[]
    | MySqlMigrationManifest,
  options: LoadMySqlDatabaseMigrationsOptions = {},
): Promise<MySqlMigrationVerification> => {
  const database = await loadMySqlDatabaseMigrations(
    client,
    options,
  );
  return verifyMySqlMigrationState({
    repository:
      'ids' in repository
        ? repository.ids
        : repository,
    database,
  });
};
