import {
  noopRuleReplayProbe,
} from '@rulereplay/core';
import type {
  Awaitable,
  RuleReplayProbe,
} from '@rulereplay/core';
import type { PostgresClient } from './types.js';

export type TransactionIsolation =
  | 'read committed'
  | 'repeatable read'
  | 'serializable';

export interface TransactionOptions {
  isolation?: TransactionIsolation;
  readOnly?: boolean;
  deferrable?: boolean;
  probe?: RuleReplayProbe;
  failpointPrefix?: string;
}

const beginStatement = (
  options: TransactionOptions,
): string => {
  const parts = ['BEGIN'];
  if (options.isolation) {
    parts.push(`ISOLATION LEVEL ${options.isolation.toUpperCase()}`);
  }
  if (options.readOnly !== undefined) {
    parts.push(options.readOnly ? 'READ ONLY' : 'READ WRITE');
  }
  if (options.deferrable !== undefined) {
    parts.push(options.deferrable ? 'DEFERRABLE' : 'NOT DEFERRABLE');
  }
  return parts.join(' ');
};

export const withTransaction = async <T>(
  client: PostgresClient,
  run: (client: PostgresClient) => Awaitable<T>,
  options: TransactionOptions = {},
): Promise<T> => {
  const probe = options.probe ?? noopRuleReplayProbe;
  const prefix = options.failpointPrefix ?? 'transaction';
  await client.query(beginStatement(options));
  try {
    await probe.hit(`${prefix}.after-begin`);
    const result = await run(client);
    await probe.hit(`${prefix}.before-commit`);
    await client.query('COMMIT');
    await probe.hit(`${prefix}.after-commit`);
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    await probe
      .hit(`${prefix}.after-rollback`, {
        error:
          error instanceof Error ? error.message : String(error),
      })
      .catch(() => undefined);
    throw error;
  }
};
