import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';
import type { RunContext } from '@rulereplay/core';
import {
  withMySqlClient,
} from './client.js';
import {
  assertSafeMySqlIdentifier,
} from './identifiers.js';
import type {
  MySqlClient,
  MySqlStorageEngineProofOptions,
} from './types.js';

export interface MySqlStorageEngineTable {
  readonly name: string;
  readonly engine: string;
}

export interface MySqlStorageEngineProof {
  readonly current: boolean;
  readonly databaseName: string;
  readonly tables: readonly MySqlStorageEngineTable[];
  readonly missing: readonly string[];
  readonly nonTransactional: readonly MySqlStorageEngineTable[];
}

const databaseNameFromConnectionString = (
  connectionString: string,
): string | undefined => {
  const url = new URL(connectionString);
  const path = url.pathname.replace(/^\/+/, '');
  return path
    ? assertSafeMySqlIdentifier(
        decodeURIComponent(path),
        'MySQL database name',
      )
    : undefined;
};

export const verifyMySqlStorageEngines = async (
  client: MySqlClient,
  options: {
    databaseName: string;
    tables?: readonly string[];
  },
): Promise<MySqlStorageEngineProof> => {
  const databaseName = assertSafeMySqlIdentifier(
    options.databaseName,
    'MySQL database name',
  );
  const expected = options.tables
    ? [
        ...new Set(
          options.tables.map(table =>
            assertSafeMySqlIdentifier(
              table,
              'MySQL transactional table',
            ),
          ),
        ),
      ].sort()
    : undefined;
  if (expected && expected.length === 0) {
    throw new RuleReplayConfigurationError(
      'MySQL storage-engine proof requires at least one table when tables are configured.',
    );
  }
  const placeholders = expected
    ? expected.map(() => '?').join(', ')
    : '';
  const result = await client.query(
    `SELECT TABLE_NAME AS table_name,
            ENGINE AS engine
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_TYPE = 'BASE TABLE'
        ${
          expected
            ? `AND TABLE_NAME IN (${placeholders})`
            : ''
        }
      ORDER BY TABLE_NAME`,
    [databaseName, ...(expected ?? [])],
  );
  const tables = result.rows.map(row => {
    const name = row.table_name;
    const engine = row.engine;
    if (
      typeof name !== 'string' ||
      typeof engine !== 'string'
    ) {
      throw new RuleReplayConfigurationError(
        'MySQL returned malformed storage-engine metadata.',
      );
    }
    return {
      name,
      engine: engine.toUpperCase(),
    };
  });
  const names = new Set(tables.map(table => table.name));
  const missing = (expected ?? []).filter(
    table => !names.has(table),
  );
  const nonTransactional = tables.filter(
    table => table.engine !== 'INNODB',
  );
  return {
    current:
      missing.length === 0 &&
      nonTransactional.length === 0,
    databaseName,
    tables,
    missing,
    nonTransactional,
  };
};

export const assertMySqlStorageEngineProof = (
  proof: MySqlStorageEngineProof,
): void => {
  if (proof.current) return;
  const details = [
    proof.missing.length > 0
      ? `Missing tables: ${proof.missing.join(', ')}`
      : '',
    proof.nonTransactional.length > 0
      ? `Non-InnoDB tables: ${proof.nonTransactional
          .map(
            table =>
              `${table.name} (${table.engine})`,
          )
          .join(', ')}`
      : '',
    'MySQL tier refused because atomic rollback requires InnoDB tables.',
  ].filter(Boolean);
  throw new RuleReplayConfigurationError(
    details.join('\n'),
  );
};

const resolveString = async <TDatabase>(
  configured:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => unknown | Promise<unknown>)
    | undefined,
  database: TDatabase,
  context: RunContext,
  property: string,
): Promise<string | undefined> => {
  const value =
    typeof configured === 'function'
      ? await configured(database, context)
      : configured ??
        (database &&
        typeof database === 'object' &&
        property in database
          ? Reflect.get(database, property)
          : undefined);
  return typeof value === 'string' && value.trim()
    ? value
    : undefined;
};

export const proveMySqlStorageEngines = async <
  TDatabase,
>(
  database: TDatabase,
  context: RunContext,
  options: MySqlStorageEngineProofOptions<TDatabase> = {},
): Promise<MySqlStorageEngineProof> => {
  const connectionString = await resolveString(
    options.connectionString,
    database,
    context,
    'connectionString',
  );
  if (!connectionString) {
    throw new RuleReplayConfigurationError(
      'MySQL storage-engine proof requires a database connectionString or storageEngineProof.connectionString resolver.',
    );
  }
  const configuredName = await resolveString(
    options.databaseName,
    database,
    context,
    'name',
  );
  const databaseName =
    configuredName ??
    databaseNameFromConnectionString(connectionString);
  if (!databaseName) {
    throw new RuleReplayConfigurationError(
      'MySQL storage-engine proof requires a database name or a connection URL with a database path.',
    );
  }
  return withMySqlClient(
    connectionString,
    client =>
      verifyMySqlStorageEngines(client, {
        databaseName,
        tables: options.tables,
      }),
    options.clientFactory,
  );
};
