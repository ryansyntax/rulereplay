import { randomBytes } from 'node:crypto';
import { RuleReplayConfigurationError } from '@rulereplay/core';

const POSTGRES_IDENTIFIER_LIMIT = 63;
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_$]*$/i;

export const assertSafeIdentifier = (
  value: string,
  label = 'PostgreSQL identifier',
): string => {
  if (
    !value ||
    value.length > POSTGRES_IDENTIFIER_LIMIT ||
    !SAFE_IDENTIFIER.test(value)
  ) {
    throw new RuleReplayConfigurationError(
      `${label} "${value}" is unsafe. Use 1–63 letters, digits, underscores, or dollar signs, beginning with a letter or underscore.`,
    );
  }
  return value;
};

export const quoteIdentifier = (value: string): string =>
  `"${assertSafeIdentifier(value).replaceAll('"', '""')}"`;

export const disposableDatabasePrefix = (
  prefix = 'rulereplay_',
): string => {
  const normalized = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^[^a-z_]+/, '')
    .slice(0, 24);
  if (!normalized) {
    throw new RuleReplayConfigurationError(
      'A disposable database prefix must contain a letter or underscore.',
    );
  }
  return normalized.endsWith('_') ? normalized : `${normalized}_`;
};

export const disposableDatabaseName = (
  options: {
    prefix?: string;
    now?: number;
    random?: string;
    processId?: number;
  } = {},
): string => {
  const prefix = disposableDatabasePrefix(options.prefix);
  const timestamp = (options.now ?? Date.now()).toString(36);
  const processId = (options.processId ?? process.pid).toString(36);
  const random =
    options.random ?? randomBytes(5).toString('hex');
  const name =
    `${prefix}${timestamp}_${processId}_${random}`.slice(
      0,
      POSTGRES_IDENTIFIER_LIMIT,
    );
  return assertSafeIdentifier(name, 'Disposable database name');
};

export const databaseUrlWithName = (
  connectionString: string,
  databaseName: string,
): string => {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new RuleReplayConfigurationError(
      `Expected a PostgreSQL connection URL, received protocol "${url.protocol}".`,
    );
  }
  url.pathname = `/${assertSafeIdentifier(databaseName, 'Database name')}`;
  return url.toString();
};

export const creationTimeFromDatabaseName = (
  name: string,
  prefix = 'rulereplay_',
): number | undefined => {
  const normalized = disposableDatabasePrefix(prefix);
  if (!name.startsWith(normalized)) return undefined;
  const remainder = name.slice(normalized.length);
  const [timestamp] = remainder.split('_');
  if (!timestamp) return undefined;
  const parsed = Number.parseInt(timestamp, 36);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};
