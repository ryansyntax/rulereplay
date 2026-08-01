import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';
import {
  defaultMySqlClientFactory,
  withMySqlClient,
} from './client.js';
import {
  assertSafeMySqlIdentifier,
  creationTimeFromMySqlDatabaseName,
  disposableMySqlDatabaseName,
  disposableMySqlDatabasePrefix,
  mySqlDatabaseUrlWithName,
  quoteMySqlIdentifier,
} from './identifiers.js';
import type {
  DisposableMySqlDatabase,
  MySqlClientFactory,
} from './types.js';

export interface CreateDisposableMySqlDatabaseOptions {
  connectionString: string;
  adminConnectionString?: string;
  name?: string;
  prefix?: string;
  characterSet?: string;
  collation?: string;
  clientFactory?: MySqlClientFactory;
  metadata?: Record<string, unknown>;
}

const databaseNameFromUrl = (
  connectionString: string,
): string | undefined => {
  const url = new URL(connectionString);
  if (url.protocol !== 'mysql:') {
    throw new RuleReplayConfigurationError(
      `Expected a MySQL connection URL, received protocol "${url.protocol}".`,
    );
  }
  const path = url.pathname.replace(/^\/+/, '');
  return path ? decodeURIComponent(path) : undefined;
};

const serverIdentityFromUrl = (
  connectionString: string,
): string => {
  const url = new URL(connectionString);
  if (url.protocol !== 'mysql:') {
    throw new RuleReplayConfigurationError(
      `Expected a MySQL connection URL, received protocol "${url.protocol}".`,
    );
  }
  return [
    url.hostname.toLowerCase(),
    url.port || '3306',
    url.searchParams.get('socketPath') ?? '',
  ].join('\0');
};

const safeDatabaseOption = (
  value: string,
  label: string,
): string =>
  assertSafeMySqlIdentifier(value, label);

export const dropMySqlDatabase = async (options: {
  connectionString: string;
  name: string;
  clientFactory?: MySqlClientFactory;
}): Promise<void> => {
  const name = assertSafeMySqlIdentifier(
    options.name,
    'Disposable MySQL database name',
  );
  if (
    databaseNameFromUrl(options.connectionString) === name
  ) {
    throw new RuleReplayConfigurationError(
      `Cannot drop MySQL database "${name}" while using it as the administrative connection. Connect to mysql or another maintenance database.`,
    );
  }
  await withMySqlClient(
    options.connectionString,
    client =>
      client
        .query(
          `DROP DATABASE IF EXISTS ${quoteMySqlIdentifier(
            name,
          )}`,
        )
        .then(() => undefined),
    options.clientFactory,
  );
};

export const createDisposableMySqlDatabase = async (
  options: CreateDisposableMySqlDatabaseOptions,
): Promise<DisposableMySqlDatabase> => {
  const adminConnectionString =
    options.adminConnectionString ??
    options.connectionString;
  const clientFactory =
    options.clientFactory ?? defaultMySqlClientFactory;
  if (
    serverIdentityFromUrl(adminConnectionString) !==
    serverIdentityFromUrl(options.connectionString)
  ) {
    throw new RuleReplayConfigurationError(
      'The MySQL administrative and case connection URLs must identify the same host, port, and socket. Use different credentials, not a different server.',
    );
  }
  const name = options.name
    ? assertSafeMySqlIdentifier(
        options.name,
        'Disposable MySQL database name',
      )
    : disposableMySqlDatabaseName({
        prefix: options.prefix,
      });
  if (
    databaseNameFromUrl(adminConnectionString) === name
  ) {
    throw new RuleReplayConfigurationError(
      `The MySQL administrative connection already targets "${name}". Use a different maintenance database.`,
    );
  }
  const characterSet = safeDatabaseOption(
    options.characterSet ?? 'utf8mb4',
    'MySQL character set',
  );
  const collation = options.collation
    ? safeDatabaseOption(
        options.collation,
        'MySQL collation',
      )
    : undefined;
  const databaseConnectionString =
    mySqlDatabaseUrlWithName(
      options.connectionString,
      name,
    );
  let created = false;
  try {
    await withMySqlClient(
      adminConnectionString,
      async client => {
        await client.query(
          [
            `CREATE DATABASE ${quoteMySqlIdentifier(name)}`,
            `CHARACTER SET ${characterSet}`,
            collation ? `COLLATE ${collation}` : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
        created = true;
      },
      clientFactory,
    );
  } catch (creationError) {
    if (!created) throw creationError;
    try {
      await dropMySqlDatabase({
        connectionString: adminConnectionString,
        name,
        clientFactory,
      });
    } catch (cleanupError) {
      throw new AggregateError(
        [creationError, cleanupError],
        `Creating disposable MySQL database "${name}" failed after creation and compensating cleanup also failed.`,
      );
    }
    throw creationError;
  }

  let disposePromise: Promise<void> | undefined;
  const database: DisposableMySqlDatabase = {
    name,
    connectionString: databaseConnectionString,
    createdAt: new Date().toISOString(),
    ...(options.metadata
      ? { metadata: options.metadata }
      : {}),
    dispose() {
      disposePromise ??= dropMySqlDatabase({
        connectionString: adminConnectionString,
        name,
        clientFactory,
      }).catch(error => {
        disposePromise = undefined;
        throw error;
      });
      return disposePromise;
    },
  };
  return Object.freeze(database);
};

export interface CleanupDisposableMySqlDatabasesOptions {
  connectionString: string;
  prefix?: string;
  olderThanMs?: number;
  now?: number;
  clientFactory?: MySqlClientFactory;
}

export const cleanupDisposableMySqlDatabases = async (
  options: CleanupDisposableMySqlDatabasesOptions,
): Promise<string[]> => {
  const prefix = disposableMySqlDatabasePrefix(
    options.prefix,
  );
  const now = options.now ?? Date.now();
  const olderThanMs =
    options.olderThanMs ?? 60 * 60 * 1_000;
  if (
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isFinite(olderThanMs) ||
    olderThanMs < 0
  ) {
    throw new RuleReplayConfigurationError(
      'Disposable MySQL cleanup age and current time must be non-negative finite numbers.',
    );
  }
  const names = await withMySqlClient(
    options.connectionString,
    async client => {
      const result = await client.query<{
        database_name: string;
      }>(
        `SELECT SCHEMA_NAME AS database_name
           FROM information_schema.SCHEMATA
          WHERE SCHEMA_NAME LIKE ? ESCAPE '\\\\'
          ORDER BY SCHEMA_NAME`,
        [
          `${prefix.replaceAll(
            '\\',
            '\\\\',
          ).replaceAll('%', '\\%').replaceAll(
            '_',
            '\\_',
          )}%`,
        ],
      );
      return result.rows
        .map(row => row.database_name)
        .filter(name => typeof name === 'string');
    },
    options.clientFactory,
  );
  const cutoff = now - olderThanMs;
  const candidates = names.filter(name => {
    const created =
      creationTimeFromMySqlDatabaseName(name, prefix);
    return created !== undefined && created <= cutoff;
  });
  for (const name of candidates) {
    await dropMySqlDatabase({
      connectionString: options.connectionString,
      name,
      clientFactory: options.clientFactory,
    });
  }
  return candidates;
};
