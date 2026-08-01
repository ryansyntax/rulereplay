import { createHash } from 'node:crypto';
import { stableStringify } from '@rulereplay/core';
import type { PostgresClient } from './types.js';

export const advisoryLockKey = (
  namespace: string,
  identity: unknown,
): string => {
  const digest = createHash('sha256')
    .update(namespace)
    .update('\0')
    .update(stableStringify(identity))
    .digest();
  return digest.readBigInt64BE(0).toString();
};

export const acquireAdvisoryLock = async (
  client: PostgresClient,
  key: string | bigint,
): Promise<void> => {
  await client.query(
    'SELECT pg_advisory_lock($1::bigint) AS acquired',
    [key.toString()],
  );
};

export const releaseAdvisoryLock = async (
  client: PostgresClient,
  key: string | bigint,
): Promise<boolean> => {
  const result = await client.query<{ released: boolean }>(
    'SELECT pg_advisory_unlock($1::bigint) AS released',
    [key.toString()],
  );
  return result.rows[0]?.released ?? false;
};

export const tryAdvisoryLock = async (
  client: PostgresClient,
  key: string | bigint,
): Promise<boolean> => {
  const result = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock($1::bigint) AS acquired',
    [key.toString()],
  );
  return result.rows[0]?.acquired ?? false;
};

export const withAdvisoryLock = async <T>(
  client: PostgresClient,
  key: string | bigint,
  run: () => Promise<T>,
): Promise<T> => {
  await acquireAdvisoryLock(client, key);
  try {
    return await run();
  } finally {
    await releaseAdvisoryLock(client, key);
  }
};

export const acquireTransactionAdvisoryLock = async (
  client: PostgresClient,
  key: string | bigint,
): Promise<void> => {
  await client.query(
    'SELECT pg_advisory_xact_lock($1::bigint) AS acquired',
    [key.toString()],
  );
};
