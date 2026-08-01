import {
  chmod,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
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
import {
  assertSafeIdentifier,
} from './identifiers.js';
import type {
  PostgresClientFactory,
  PostgresFailureInspectionOptions,
} from './types.js';

export const POSTGRES_INSPECTION_VERSION = 1 as const;
const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1_000;
const MAX_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

export interface PostgresInspectionManifest {
  readonly version: 1;
  readonly id: string;
  readonly databaseName: string;
  readonly lawId: string;
  readonly tier: string;
  readonly seed: number;
  readonly run: number;
  readonly retainedAt: string;
  readonly expiresAt: string;
  readonly owner: {
    readonly processId: number;
    readonly token: string;
  };
}

export interface WrittenPostgresInspection {
  readonly path: string;
  readonly manifest: PostgresInspectionManifest;
}

const retentionMs = (
  options: PostgresFailureInspectionOptions,
): number => {
  const value =
    options.retainForMs ?? DEFAULT_RETENTION_MS;
  if (
    !Number.isFinite(value) ||
    value < 1 ||
    value > MAX_RETENTION_MS
  ) {
    throw new RuleReplayConfigurationError(
      'PostgreSQL failure inspection retention must be between 1ms and 30 days.',
    );
  }
  return value;
};

const inspectionDirectory = (
  options: PostgresFailureInspectionOptions,
): string =>
  resolve(
    options.directory ??
      '.rulereplay/postgres-inspections',
  );

export const writePostgresInspectionManifest = async (
  databaseName: string,
  context: RunContext,
  options: PostgresFailureInspectionOptions = {},
): Promise<WrittenPostgresInspection> => {
  const safeDatabaseName = assertSafeIdentifier(
    databaseName,
    'Retained database name',
  );
  const now = options.now?.() ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'PostgreSQL failure inspection clock returned an invalid date.',
    );
  }
  const retainedAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + retentionMs(options),
  ).toISOString();
  const manifest = validateInspectionManifest({
    version: POSTGRES_INSPECTION_VERSION,
    id: `POSTGRES-${contentHash(
      {
        databaseName: safeDatabaseName,
        lawId: context.lawId,
        seed: context.seed,
        run: context.run,
      },
      16,
    ).toUpperCase()}`,
    databaseName: safeDatabaseName,
    lawId: context.lawId,
    tier: context.tier,
    seed: context.seed,
    run: context.run,
    retainedAt,
    expiresAt,
    owner: {
      processId: process.pid,
      token: randomUUID(),
    },
  });
  const directory = inspectionDirectory(options);
  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });
  await chmod(directory, 0o700);
  const path = join(
    directory,
    `${safeDatabaseName}.json`,
  );
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      `${JSON.stringify(manifest, null, 2)}\n`,
      {
        encoding: 'utf8',
        mode: 0o600,
      },
    );
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return {
    path,
    manifest,
  };
};

const manifestError = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid PostgreSQL inspection manifest: ${message}.`,
  );
};

const validateInspectionManifest = (
  value: unknown,
): PostgresInspectionManifest => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return manifestError('root must be an object');
  }
  const manifest = value as Record<string, unknown>;
  if (manifest.version !== POSTGRES_INSPECTION_VERSION) {
    throw new RuleReplayConfigurationError(
      `Unsupported PostgreSQL inspection manifest version: ${String(manifest.version)}.`,
    );
  }
  const allowedKeys = new Set([
    'version',
    'id',
    'databaseName',
    'lawId',
    'tier',
    'seed',
    'run',
    'retainedAt',
    'expiresAt',
    'owner',
  ]);
  const unknownKey = Object.keys(manifest).find(
    key => !allowedKeys.has(key),
  );
  if (unknownKey) {
    manifestError(`unexpected field "${unknownKey}"`);
  }
  for (const key of [
    'id',
    'databaseName',
    'lawId',
    'tier',
    'retainedAt',
    'expiresAt',
  ]) {
    if (
      typeof manifest[key] !== 'string' ||
      !(manifest[key] as string).trim()
    ) {
      manifestError(`${key} must be a visible string`);
    }
  }
  if (
    !Number.isSafeInteger(manifest.seed) ||
    !Number.isSafeInteger(manifest.run) ||
    (manifest.run as number) < 0
  ) {
    manifestError(
      'seed must be a safe integer and run a non-negative safe integer',
    );
  }
  const owner =
    manifest.owner &&
    typeof manifest.owner === 'object' &&
    !Array.isArray(manifest.owner)
      ? (manifest.owner as Record<string, unknown>)
      : manifestError('owner must be an object');
  if (
    !Number.isSafeInteger(owner.processId) ||
    (owner.processId as number) < 0 ||
    typeof owner.token !== 'string' ||
    !owner.token.trim() ||
    Object.keys(owner).some(
      key => key !== 'processId' && key !== 'token',
    )
  ) {
    manifestError(
      'owner requires only a non-negative processId and visible token',
    );
  }
  const retainedAt = manifest.retainedAt as string;
  const expiresAt = manifest.expiresAt as string;
  if (
    Number.isNaN(Date.parse(retainedAt)) ||
    Number.isNaN(Date.parse(expiresAt))
  ) {
    manifestError(
      'retainedAt and expiresAt must be timestamps',
    );
  }
  if (Date.parse(expiresAt) <= Date.parse(retainedAt)) {
    manifestError('expiresAt must follow retainedAt');
  }
  assertSafeIdentifier(
    manifest.databaseName as string,
    'Retained database name',
  );
  const expectedId = `POSTGRES-${contentHash(
    {
      databaseName: manifest.databaseName,
      lawId: manifest.lawId,
      seed: manifest.seed,
      run: manifest.run,
    },
    16,
  ).toUpperCase()}`;
  if (manifest.id !== expectedId) {
    manifestError('id does not match the manifest contents');
  }
  return Object.freeze({
    ...(manifest as unknown as PostgresInspectionManifest),
    owner: Object.freeze({
      processId: owner.processId as number,
      token: owner.token as string,
    }),
  });
};

export const readPostgresInspectionManifest = async (
  path: string,
): Promise<PostgresInspectionManifest> => {
  const resolved = resolve(path);
  const source = await readFile(resolved, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid PostgreSQL inspection manifest JSON at "${resolved}".`,
      { cause: error },
    );
  }
  return validateInspectionManifest(value);
};

export interface RetainedDatabaseInspection {
  readonly manifest: PostgresInspectionManifest;
  readonly expired: boolean;
  readonly database:
    | {
        readonly exists: false;
      }
    | {
        readonly exists: true;
        readonly isTemplate: boolean;
        readonly allowsConnections: boolean;
        readonly sizeBytes: number;
        readonly activeConnections: number;
      };
}

export const inspectRetainedDatabase = async (options: {
  manifest:
    | string
    | PostgresInspectionManifest;
  connectionString: string;
  clientFactory?: PostgresClientFactory;
  now?: Date;
}): Promise<RetainedDatabaseInspection> => {
  const manifest =
    typeof options.manifest === 'string'
      ? await readPostgresInspectionManifest(
          options.manifest,
        )
      : validateInspectionManifest(
          options.manifest,
        );
  const now = options.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'PostgreSQL retained database inspection requires a valid current date.',
    );
  }
  const result = await withPostgresClient(
    options.connectionString,
    client =>
      client.query<{
        datistemplate: boolean;
        datallowconn: boolean;
        size_bytes: string;
        active_connections: string;
      }>(
        `SELECT datistemplate,
                datallowconn,
                pg_database_size(datname)::text AS size_bytes,
                (
                  SELECT count(*)::text
                    FROM pg_stat_activity
                   WHERE datname = $1
                ) AS active_connections
           FROM pg_database
          WHERE datname = $1`,
        [manifest.databaseName],
      ),
    options.clientFactory,
  );
  const database = result.rows[0];
  const sizeBytes = database
    ? Number(database.size_bytes)
    : undefined;
  const activeConnections = database
    ? Number(database.active_connections)
    : undefined;
  if (
    database &&
    (typeof database.datistemplate !== 'boolean' ||
      typeof database.datallowconn !== 'boolean' ||
      !Number.isSafeInteger(sizeBytes) ||
      (sizeBytes as number) < 0 ||
      !Number.isSafeInteger(activeConnections) ||
      (activeConnections as number) < 0)
  ) {
    throw new RuleReplayConfigurationError(
      'PostgreSQL returned malformed retained database inspection metadata.',
    );
  }
  return {
    manifest,
    expired:
      now.getTime() >= Date.parse(manifest.expiresAt),
    database: database
      ? {
          exists: true,
          isTemplate: database.datistemplate,
          allowsConnections: database.datallowconn,
          sizeBytes: sizeBytes as number,
          activeConnections:
            activeConnections as number,
        }
      : { exists: false },
  };
};
