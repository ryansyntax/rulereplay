import { RuleReplayConfigurationError } from '@rulereplay/core';
import {
  defaultPostgresClientFactory,
  withPostgresClient,
} from './client.js';
import {
  assertSafeIdentifier,
  creationTimeFromDatabaseName,
  databaseUrlWithName,
  disposableDatabaseName,
  disposableDatabasePrefix,
  quoteIdentifier,
} from './identifiers.js';
import type {
  DisposableDatabase,
  PostgresClientFactory,
} from './types.js';

export interface CreateDisposableDatabaseOptions {
  connectionString: string;
  adminConnectionString?: string;
  name?: string;
  prefix?: string;
  template?: string;
  owner?: string;
  clientFactory?: PostgresClientFactory;
  metadata?: Record<string, unknown>;
}

const databaseNameFromUrl = (
  connectionString: string,
): string | undefined => {
  const path = new URL(connectionString).pathname.replace(/^\/+/, '');
  return path ? decodeURIComponent(path) : undefined;
};

export const dropDatabase = async (options: {
  connectionString: string;
  name: string;
  clientFactory?: PostgresClientFactory;
  recoverTemplate?: boolean;
}): Promise<void> => {
  const name = assertSafeIdentifier(
    options.name,
    'Disposable database name',
  );
  if (databaseNameFromUrl(options.connectionString) === name) {
    throw new RuleReplayConfigurationError(
      `Cannot drop database "${name}" while using it as the administrative connection. Connect to postgres or another maintenance database.`,
    );
  }
  await withPostgresClient(
    options.connectionString,
    async client => {
      if (options.recoverTemplate) {
        const state = await client.query<{
          datistemplate: boolean;
          datallowconn: boolean;
        }>(
          `SELECT datistemplate, datallowconn
             FROM pg_database
            WHERE datname = $1`,
          [name],
        );
        const database = state.rows[0];
        if (!database) return;
        if (
          database.datistemplate ||
          !database.datallowconn
        ) {
          await client.query(
            `ALTER DATABASE ${quoteIdentifier(
              name,
            )} WITH IS_TEMPLATE false ALLOW_CONNECTIONS true`,
          );
        }
      }
      await client.query(
        `SELECT pg_terminate_backend(pid)
           FROM pg_stat_activity
          WHERE datname = $1
            AND pid <> pg_backend_pid()`,
        [name],
      );
      await client.query(
        `DROP DATABASE IF EXISTS ${quoteIdentifier(name)}`,
      );
    },
    options.clientFactory,
  );
};

export const createDisposableDatabase = async (
  options: CreateDisposableDatabaseOptions,
): Promise<DisposableDatabase> => {
  const adminConnectionString =
    options.adminConnectionString ?? options.connectionString;
  const clientFactory =
    options.clientFactory ?? defaultPostgresClientFactory;
  const name = options.name
    ? assertSafeIdentifier(options.name, 'Disposable database name')
    : disposableDatabaseName({ prefix: options.prefix });
  if (databaseNameFromUrl(adminConnectionString) === name) {
    throw new RuleReplayConfigurationError(
      `The administrative connection already targets "${name}". Use a different maintenance database.`,
    );
  }
  const template = options.template
    ? assertSafeIdentifier(options.template, 'Template database name')
    : undefined;
  const owner = options.owner
    ? assertSafeIdentifier(options.owner, 'Database owner')
    : undefined;
  const clauses = [
    owner ? `OWNER ${quoteIdentifier(owner)}` : '',
    template ? `TEMPLATE ${quoteIdentifier(template)}` : '',
  ].filter(Boolean);

  await withPostgresClient(
    adminConnectionString,
    client =>
      client
        .query(
          `CREATE DATABASE ${quoteIdentifier(name)}${
            clauses.length > 0 ? ` WITH ${clauses.join(' ')}` : ''
          }`,
        )
        .then(() => undefined),
    clientFactory,
  );

  let disposePromise: Promise<void> | undefined;
  const database: DisposableDatabase = {
    name,
    connectionString: databaseUrlWithName(
      options.connectionString,
      name,
    ),
    createdAt: new Date().toISOString(),
    ...(template ? { template } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
    dispose() {
      disposePromise ??= dropDatabase({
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

export interface DisposableDatabaseTemplate
  extends DisposableDatabase {
  clone(options?: {
    name?: string;
    prefix?: string;
    metadata?: Record<string, unknown>;
  }): Promise<DisposableDatabase>;
}

export const createDatabaseTemplate = async (
  options: Omit<CreateDisposableDatabaseOptions, 'template'> & {
    migrate: (database: DisposableDatabase) => Promise<void>;
  },
): Promise<DisposableDatabaseTemplate> => {
  const adminConnectionString =
    options.adminConnectionString ?? options.connectionString;
  const clientFactory =
    options.clientFactory ?? defaultPostgresClientFactory;
  const source = await createDisposableDatabase({
    ...options,
    prefix: options.prefix ?? 'rulereplay_template_',
  });
  try {
    await options.migrate(source);
    await withPostgresClient(
      adminConnectionString,
      client =>
        client
          .query(
            `ALTER DATABASE ${quoteIdentifier(
              source.name,
            )} WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`,
          )
          .then(() => undefined),
      clientFactory,
    );
  } catch (error) {
    await dropDatabase({
      connectionString: adminConnectionString,
      name: source.name,
      clientFactory,
      recoverTemplate: true,
    }).catch(() => undefined);
    throw error;
  }

  let disposePromise: Promise<void> | undefined;
  const template: DisposableDatabaseTemplate = {
    ...source,
    async clone(cloneOptions = {}) {
      return createDisposableDatabase({
        connectionString: options.connectionString,
        adminConnectionString,
        clientFactory,
        name: cloneOptions.name,
        prefix: cloneOptions.prefix ?? 'rulereplay_',
        template: source.name,
        metadata: cloneOptions.metadata,
      });
    },
    dispose() {
      disposePromise ??= dropDatabase({
        connectionString: adminConnectionString,
        name: source.name,
        clientFactory,
        recoverTemplate: true,
      }).catch(error => {
        disposePromise = undefined;
        throw error;
      });
      return disposePromise;
    },
  };
  return Object.freeze(template);
};

export interface CleanupDisposableDatabasesOptions {
  connectionString: string;
  prefix?: string;
  olderThanMs?: number;
  now?: number;
  clientFactory?: PostgresClientFactory;
}

export const cleanupDisposableDatabases = async (
  options: CleanupDisposableDatabasesOptions,
): Promise<string[]> => {
  const prefix = options.prefix ?? 'rulereplay_';
  const normalizedPrefix = disposableDatabasePrefix(prefix);
  const clientFactory =
    options.clientFactory ?? defaultPostgresClientFactory;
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
      'Disposable database cleanup age and current time must be non-negative finite numbers.',
    );
  }
  const rows = await withPostgresClient(
    options.connectionString,
    client =>
      client.query<{ datname: string }>(
        `SELECT datname
           FROM pg_database
          WHERE datname LIKE $1
            AND datname <> current_database()
          ORDER BY datname`,
        [`${normalizedPrefix}%`],
    ),
    clientFactory,
  );
  const templatePrefix = `${normalizedPrefix}template_`;
  const candidates = rows.rows
    .map(row => row.datname)
    .filter(name => name.startsWith(normalizedPrefix))
    .filter(name => {
      const created = creationTimeFromDatabaseName(
        name,
        name.startsWith(templatePrefix)
          ? templatePrefix
          : normalizedPrefix,
      );
      return (
        created !== undefined &&
        now - created >= olderThanMs
      );
    });
  const removed: string[] = [];
  for (const name of candidates) {
    await dropDatabase({
      connectionString: options.connectionString,
      name,
      clientFactory,
      recoverTemplate: true,
    });
    removed.push(name);
  }
  return removed;
};
