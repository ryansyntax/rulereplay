import {
  noopRuleReplayProbe,
} from '@rulereplay/core';
import type {
  Awaitable,
  RuleReplayProbe,
} from '@rulereplay/core';
import type { MySqlClient } from './types.js';

export type MySqlTransactionIsolation =
  | 'read uncommitted'
  | 'read committed'
  | 'repeatable read'
  | 'serializable';

export interface MySqlTransactionOptions {
  isolation?: MySqlTransactionIsolation;
  readOnly?: boolean;
  probe?: RuleReplayProbe;
  failpointPrefix?: string;
}

export const withMySqlTransaction = async <T>(
  client: MySqlClient,
  run: (client: MySqlClient) => Awaitable<T>,
  options: MySqlTransactionOptions = {},
): Promise<T> => {
  const probe =
    options.probe ?? noopRuleReplayProbe;
  const prefix =
    options.failpointPrefix ?? 'transaction';
  if (options.isolation) {
    await client.query(
      `SET TRANSACTION ISOLATION LEVEL ${options.isolation.toUpperCase()}`,
    );
  }
  await client.query(
    `START TRANSACTION${
      options.readOnly === undefined
        ? ''
        : options.readOnly
          ? ' READ ONLY'
          : ' READ WRITE'
    }`,
  );
  let committed = false;
  try {
    await probe.hit(`${prefix}.after-begin`);
    const result = await run(client);
    await probe.hit(`${prefix}.before-commit`);
    await client.query('COMMIT');
    committed = true;
    await probe.hit(`${prefix}.after-commit`);
    return result;
  } catch (error) {
    if (committed) throw error;
    const cleanupErrors: unknown[] = [];
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      cleanupErrors.push(rollbackError);
    }
    try {
      await probe.hit(`${prefix}.after-rollback`, {
        error:
          error instanceof Error
            ? error.message
            : String(error),
      });
    } catch (probeError) {
      cleanupErrors.push(probeError);
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        'MySQL transaction failed and rollback cleanup also failed.',
      );
    }
    throw error;
  }
};
