import { createHash } from 'node:crypto';
import {
  RuleReplayConfigurationError,
  stableStringify,
} from '@rulereplay/core';
import type { MySqlClient } from './types.js';

export const mySqlAdvisoryLockName = (
  namespace: string,
  identity: unknown,
): string => {
  if (!namespace.trim()) {
    throw new RuleReplayConfigurationError(
      'A MySQL advisory lock requires a visible namespace.',
    );
  }
  return createHash('sha256')
    .update(namespace)
    .update('\0')
    .update(stableStringify(identity))
    .digest('hex');
};

const lockResult = (
  value: unknown,
  label: string,
): boolean => {
  if (value === 1 || value === 1n) return true;
  if (value === 0 || value === 0n) {
    return false;
  }
  throw new RuleReplayConfigurationError(
    `MySQL returned an invalid ${label} result: ${String(value)}.`,
  );
};

const validateLockName = (name: string): string => {
  if (!name || name.length > 64) {
    throw new RuleReplayConfigurationError(
      'A MySQL advisory lock name must contain 1–64 characters.',
    );
  }
  return name;
};

const validateTimeout = (
  timeoutSeconds: number,
): number => {
  if (
    !Number.isInteger(timeoutSeconds) ||
    timeoutSeconds < 0 ||
    timeoutSeconds > 3_600
  ) {
    throw new RuleReplayConfigurationError(
      'A MySQL advisory lock timeout must be an integer between 0 and 3600 seconds.',
    );
  }
  return timeoutSeconds;
};

export const acquireMySqlAdvisoryLock = async (
  client: MySqlClient,
  name: string,
  options: { timeoutSeconds?: number } = {},
): Promise<boolean> => {
  const result = await client.query(
    'SELECT GET_LOCK(?, ?) AS acquired',
    [
      validateLockName(name),
      validateTimeout(options.timeoutSeconds ?? 0),
    ],
  );
  return lockResult(
    result.rows[0]?.acquired,
    'GET_LOCK',
  );
};

export const releaseMySqlAdvisoryLock = async (
  client: MySqlClient,
  name: string,
): Promise<boolean> => {
  const result = await client.query(
    'SELECT RELEASE_LOCK(?) AS released',
    [validateLockName(name)],
  );
  return lockResult(
    result.rows[0]?.released,
    'RELEASE_LOCK',
  );
};

export const withMySqlAdvisoryLock = async <T>(
  client: MySqlClient,
  name: string,
  run: () => Promise<T>,
  options: { timeoutSeconds?: number } = {},
): Promise<T> => {
  const acquired = await acquireMySqlAdvisoryLock(
    client,
    name,
    options,
  );
  if (!acquired) {
    throw new RuleReplayConfigurationError(
      `MySQL advisory lock "${name}" was not acquired within ${String(
        options.timeoutSeconds ?? 0,
      )} seconds.`,
    );
  }
  const outcome = await (async (): Promise<
    | {
        status: 'fulfilled';
        value: T;
      }
    | {
        status: 'rejected';
        reason: unknown;
      }
  > => {
    try {
      return {
        status: 'fulfilled',
        value: await run(),
      };
    } catch (reason) {
      return { status: 'rejected', reason };
    }
  })();
  let released = false;
  let releaseError: unknown;
  try {
    released = await releaseMySqlAdvisoryLock(
      client,
      name,
    );
  } catch (error) {
    releaseError = error;
  }
  if (!released || releaseError !== undefined) {
    const error =
      releaseError ??
      new RuleReplayConfigurationError(
        `MySQL advisory lock "${name}" was not owned when release was attempted.`,
      );
    if (outcome.status === 'rejected') {
      throw new AggregateError(
        [outcome.reason, error],
        `MySQL advisory lock "${name}" failed during use and release.`,
      );
    }
    throw error;
  }
  if (outcome.status === 'rejected') {
    throw outcome.reason;
  }
  return outcome.value;
};
