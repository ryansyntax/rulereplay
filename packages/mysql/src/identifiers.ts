import { randomBytes } from 'node:crypto';
import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';

const MYSQL_IDENTIFIER_LIMIT = 64;
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_$]*$/i;

export const assertSafeMySqlIdentifier = (
  value: string,
  label = 'MySQL identifier',
): string => {
  if (
    !value ||
    value.length > MYSQL_IDENTIFIER_LIMIT ||
    !SAFE_IDENTIFIER.test(value)
  ) {
    throw new RuleReplayConfigurationError(
      `${label} "${value}" is unsafe. Use 1–64 letters, digits, underscores, or dollar signs, beginning with a letter or underscore.`,
    );
  }
  return value;
};

export const quoteMySqlIdentifier = (
  value: string,
): string =>
  `\`${assertSafeMySqlIdentifier(value).replaceAll(
    '`',
    '``',
  )}\``;

export const disposableMySqlDatabasePrefix = (
  prefix = 'rulereplay_',
): string => {
  const normalized = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^[^a-z_]+/, '')
    .slice(0, 24);
  if (!normalized) {
    throw new RuleReplayConfigurationError(
      'A disposable MySQL database prefix must contain a letter or underscore.',
    );
  }
  return normalized.endsWith('_')
    ? normalized
    : `${normalized}_`;
};

export const disposableMySqlDatabaseName = (
  options: {
    prefix?: string;
    now?: number;
    random?: string;
    processId?: number;
  } = {},
): string => {
  const prefix = disposableMySqlDatabasePrefix(
    options.prefix,
  );
  const timestamp = (options.now ?? Date.now()).toString(36);
  const processId = (
    options.processId ?? process.pid
  ).toString(36);
  const random =
    options.random ?? randomBytes(5).toString('hex');
  return assertSafeMySqlIdentifier(
    `${prefix}${timestamp}_${processId}_${random}`.slice(
      0,
      MYSQL_IDENTIFIER_LIMIT,
    ),
    'Disposable MySQL database name',
  );
};

export const mySqlDatabaseUrlWithName = (
  connectionString: string,
  databaseName: string,
): string => {
  const url = new URL(connectionString);
  if (url.protocol !== 'mysql:') {
    throw new RuleReplayConfigurationError(
      `Expected a MySQL connection URL, received protocol "${url.protocol}".`,
    );
  }
  url.pathname = `/${assertSafeMySqlIdentifier(
    databaseName,
    'MySQL database name',
  )}`;
  return url.toString();
};

export const creationTimeFromMySqlDatabaseName = (
  name: string,
  prefix = 'rulereplay_',
): number | undefined => {
  const normalized =
    disposableMySqlDatabasePrefix(prefix);
  if (!name.startsWith(normalized)) return undefined;
  const [timestamp] = name
    .slice(normalized.length)
    .split('_');
  if (!timestamp) return undefined;
  const parsed = Number.parseInt(timestamp, 36);
  return Number.isSafeInteger(parsed)
    ? parsed
    : undefined;
};
