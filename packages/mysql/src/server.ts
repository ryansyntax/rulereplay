import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';
import type { RunContext } from '@rulereplay/core';
import {
  withMySqlClient,
} from './client.js';
import type {
  MySqlClient,
  MySqlServerProofOptions,
} from './types.js';

const DEFAULT_ALLOWED_SERIES = [
  '8.0',
  '8.4',
] as const;
const SERIES = /^\d+\.\d+$/;

export interface MySqlServerProof {
  readonly current: boolean;
  readonly vendor: 'mysql' | 'mariadb' | 'unknown';
  readonly version: string;
  readonly versionComment: string;
  readonly series: string;
  readonly allowedSeries: readonly string[];
}

const visibleString = (
  value: unknown,
  label: string,
): string => {
  if (
    typeof value !== 'string' ||
    !value.trim()
  ) {
    throw new RuleReplayConfigurationError(
      `MySQL returned invalid ${label} server metadata.`,
    );
  }
  return value.trim();
};

const normalizeAllowedSeries = (
  configured: readonly string[] | undefined,
): string[] => {
  const values = configured ?? DEFAULT_ALLOWED_SERIES;
  if (values.length === 0) {
    throw new RuleReplayConfigurationError(
      'MySQL server proof requires at least one allowed release series.',
    );
  }
  const normalized = [
    ...new Set(
      values.map(value => value.trim()),
    ),
  ].sort();
  const invalid = normalized.find(
    value => !SERIES.test(value),
  );
  if (invalid) {
    throw new RuleReplayConfigurationError(
      `MySQL allowed release series "${invalid}" is invalid. Use major.minor, for example "8.4".`,
    );
  }
  return normalized;
};

export const verifyMySqlServer = async (
  client: MySqlClient,
  options: {
    allowedSeries?: readonly string[];
  } = {},
): Promise<MySqlServerProof> => {
  const result = await client.query(
    `SELECT VERSION() AS version,
            @@version_comment AS version_comment`,
  );
  const row = result.rows[0];
  if (!row) {
    throw new RuleReplayConfigurationError(
      'MySQL returned no server identity metadata.',
    );
  }
  const version = visibleString(
    row.version,
    'version',
  );
  const versionComment = visibleString(
    row.version_comment,
    'version comment',
  );
  const identity =
    `${version} ${versionComment}`;
  const vendor = /mariadb/i.test(identity)
    ? 'mariadb'
    : /percona|aurora|tidb|vitess/i.test(
          identity,
        )
      ? 'unknown'
      : 'mysql';
  const match = /^(\d+\.\d+)(?:\.|$)/.exec(version);
  const series = match?.[1] ?? '';
  if (!series) {
    throw new RuleReplayConfigurationError(
      `MySQL server version "${version}" does not begin with major.minor.`,
    );
  }
  const allowedSeries = normalizeAllowedSeries(
    options.allowedSeries,
  );
  return {
    current:
      vendor === 'mysql' &&
      allowedSeries.includes(series),
    vendor,
    version,
    versionComment,
    series,
    allowedSeries,
  };
};

export const assertAuthoritativeMySqlServerProof = (
  proof: MySqlServerProof,
): void => {
  if (proof.current) return;
  if (proof.vendor !== 'mysql') {
    throw new RuleReplayConfigurationError(
      `MySQL tier refused server "${proof.version}" (${proof.versionComment}) because its vendor is ${proof.vendor}. MariaDB and unknown MySQL-compatible servers require a separate authoritative adapter.`,
    );
  }
  throw new RuleReplayConfigurationError(
    `MySQL tier refused server series "${proof.series}". Allowed series: ${proof.allowedSeries.join(', ')}. Test and configure serverProof.allowedSeries explicitly before treating another release as authoritative.`,
  );
};

const databaseConnectionString = async <TDatabase>(
  database: TDatabase,
  context: RunContext,
  options: MySqlServerProofOptions<TDatabase>,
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
      'MySQL server proof requires a database connectionString or serverProof.connectionString resolver.',
    );
  }
  return connectionString;
};

export const proveMySqlServer = async <TDatabase>(
  database: TDatabase,
  context: RunContext,
  options: MySqlServerProofOptions<TDatabase> = {},
): Promise<MySqlServerProof> => {
  const connectionString =
    await databaseConnectionString(
      database,
      context,
      options,
    );
  return withMySqlClient(
    connectionString,
    client =>
      verifyMySqlServer(client, {
        allowedSeries: options.allowedSeries,
      }),
    options.clientFactory,
  );
};
