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
import type { RunContext } from '@rulereplay/core';
import {
  withMySqlClient,
} from './client.js';
import {
  assertSafeMySqlIdentifier,
} from './identifiers.js';
import type {
  MySqlClientFactory,
  MySqlFailureInspectionOptions,
} from './types.js';

export const MYSQL_INSPECTION_VERSION = 1 as const;
const DEFAULT_RETENTION_MS =
  24 * 60 * 60 * 1_000;
const MAX_RETENTION_MS =
  30 * 24 * 60 * 60 * 1_000;

export interface MySqlInspectionManifest {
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

export interface WrittenMySqlInspection {
  readonly path: string;
  readonly manifest: MySqlInspectionManifest;
}

const retentionMs = (
  options: MySqlFailureInspectionOptions,
): number => {
  const value =
    options.retainForMs ?? DEFAULT_RETENTION_MS;
  if (
    !Number.isFinite(value) ||
    value < 1 ||
    value > MAX_RETENTION_MS
  ) {
    throw new RuleReplayConfigurationError(
      'MySQL failure inspection retention must be between 1ms and 30 days.',
    );
  }
  return value;
};

const inspectionDirectory = (
  options: MySqlFailureInspectionOptions,
): string =>
  resolve(
    options.directory ??
      '.rulereplay/mysql-inspections',
  );

const manifestError = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid MySQL inspection manifest: ${message}.`,
  );
};

const visibleString = (
  record: Record<string, unknown>,
  key: string,
): string => {
  const value = record[key];
  if (
    typeof value !== 'string' ||
    !value.trim()
  ) {
    return manifestError(
      `${key} must be a visible string`,
    );
  }
  return value;
};

const validateMySqlInspectionManifest = (
  value: unknown,
): MySqlInspectionManifest => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return manifestError('root must be an object');
  }
  const manifest = value as Record<string, unknown>;
  if (manifest.version !== MYSQL_INSPECTION_VERSION) {
    throw new RuleReplayConfigurationError(
      `Unsupported MySQL inspection manifest version: ${String(
        manifest.version,
      )}.`,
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
  const databaseName = visibleString(
    manifest,
    'databaseName',
  );
  const lawId = visibleString(manifest, 'lawId');
  const tier = visibleString(manifest, 'tier');
  const retainedAt = visibleString(
    manifest,
    'retainedAt',
  );
  const expiresAt = visibleString(
    manifest,
    'expiresAt',
  );
  const id = visibleString(manifest, 'id');
  if (
    !Number.isSafeInteger(manifest.seed) ||
    !Number.isSafeInteger(manifest.run) ||
    Number(manifest.run) < 0
  ) {
    manifestError(
      'seed must be a safe integer and run a non-negative safe integer',
    );
  }
  if (
    !manifest.owner ||
    typeof manifest.owner !== 'object' ||
    Array.isArray(manifest.owner)
  ) {
    manifestError('owner must be an object');
  }
  const owner = manifest.owner as Record<
    string,
    unknown
  >;
  const ownerToken = visibleString(owner, 'token');
  if (
    !Number.isSafeInteger(owner.processId) ||
    Number(owner.processId) < 0 ||
    Object.keys(owner).some(
      key =>
        key !== 'processId' && key !== 'token',
    )
  ) {
    manifestError(
      'owner requires only a non-negative processId and visible token',
    );
  }
  if (
    Number.isNaN(Date.parse(retainedAt)) ||
    Number.isNaN(Date.parse(expiresAt)) ||
    Date.parse(expiresAt) <= Date.parse(retainedAt)
  ) {
    manifestError(
      'expiresAt must be a timestamp after retainedAt',
    );
  }
  assertSafeMySqlIdentifier(
    databaseName,
    'Retained MySQL database name',
  );
  const seed = Number(manifest.seed);
  const run = Number(manifest.run);
  const expectedId = `MYSQL-${contentHash(
    {
      databaseName,
      lawId,
      seed,
      run,
    },
    16,
  ).toUpperCase()}`;
  if (id !== expectedId) {
    manifestError(
      'id does not match the manifest contents',
    );
  }
  return Object.freeze({
    version: MYSQL_INSPECTION_VERSION,
    id,
    databaseName,
    lawId,
    tier,
    seed,
    run,
    retainedAt,
    expiresAt,
    owner: Object.freeze({
      processId: Number(owner.processId),
      token: ownerToken,
    }),
  });
};

export const writeMySqlInspectionManifest = async (
  databaseName: string,
  context: RunContext,
  options: MySqlFailureInspectionOptions = {},
): Promise<WrittenMySqlInspection> => {
  const safeDatabaseName =
    assertSafeMySqlIdentifier(
      databaseName,
      'Retained MySQL database name',
    );
  const now = options.now?.() ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'MySQL failure inspection clock returned an invalid date.',
    );
  }
  const retainedAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + retentionMs(options),
  ).toISOString();
  const manifest = validateMySqlInspectionManifest({
    version: MYSQL_INSPECTION_VERSION,
    id: `MYSQL-${contentHash(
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
  return { path, manifest };
};

export const readMySqlInspectionManifest = async (
  path: string,
): Promise<MySqlInspectionManifest> => {
  const resolved = resolve(path);
  const source = await readFile(resolved, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid MySQL inspection manifest JSON at "${resolved}".`,
      { cause: error },
    );
  }
  return validateMySqlInspectionManifest(value);
};

const nonNegativeInteger = (
  value: unknown,
  label: string,
): number => {
  const parsed =
    typeof value === 'bigint'
      ? Number(value)
      : typeof value === 'string'
        ? Number(value)
        : value;
  if (
    typeof parsed !== 'number' ||
    !Number.isSafeInteger(parsed) ||
    parsed < 0
  ) {
    throw new RuleReplayConfigurationError(
      `MySQL returned invalid ${label} inspection metadata.`,
    );
  }
  return parsed;
};

export interface RetainedMySqlDatabaseInspection {
  readonly manifest: MySqlInspectionManifest;
  readonly expired: boolean;
  readonly database:
    | {
        readonly exists: false;
      }
    | {
        readonly exists: true;
        readonly sizeBytes: number;
        readonly activeConnections: number;
      };
}

export const inspectRetainedMySqlDatabase = async (
  options: {
    manifest:
      | string
      | MySqlInspectionManifest;
    connectionString: string;
    clientFactory?: MySqlClientFactory;
    now?: Date;
  },
): Promise<RetainedMySqlDatabaseInspection> => {
  const manifest =
    typeof options.manifest === 'string'
      ? await readMySqlInspectionManifest(
          options.manifest,
        )
      : validateMySqlInspectionManifest(
          options.manifest,
        );
  const now = options.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'MySQL retained database inspection requires a valid current date.',
    );
  }
  const result = await withMySqlClient(
    options.connectionString,
    client =>
      client.query(
        `SELECT s.SCHEMA_NAME AS database_name,
                COALESCE((
                  SELECT SUM(t.DATA_LENGTH + t.INDEX_LENGTH)
                    FROM information_schema.TABLES t
                   WHERE t.TABLE_SCHEMA = s.SCHEMA_NAME
                ), 0) AS size_bytes,
                (
                  SELECT COUNT(*)
                    FROM information_schema.PROCESSLIST p
                   WHERE p.DB = s.SCHEMA_NAME
                ) AS active_connections
           FROM information_schema.SCHEMATA s
          WHERE s.SCHEMA_NAME = ?`,
        [manifest.databaseName],
      ),
    options.clientFactory,
  );
  const database = result.rows[0];
  return {
    manifest,
    expired:
      now.getTime() >=
      Date.parse(manifest.expiresAt),
    database: database
      ? {
          exists: true,
          sizeBytes: nonNegativeInteger(
            database.size_bytes,
            'size',
          ),
          activeConnections: nonNegativeInteger(
            database.active_connections,
            'active connection',
          ),
        }
      : { exists: false },
  };
};
