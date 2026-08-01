import mysql from 'mysql2/promise';
import type {
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import type {
  MySqlClient,
  MySqlClientFactory,
  MySqlQueryResult,
  MySqlValue,
} from './types.js';
import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';

const isResultSetHeader = (
  value: RowDataPacket[] | RowDataPacket[][] | ResultSetHeader,
): value is ResultSetHeader => !Array.isArray(value);

export const validateDefaultMySqlConnectionString = (
  connectionString: string,
): string => {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch (error) {
    throw new RuleReplayConfigurationError(
      'The MySQL connection string must be a valid mysql:// URL.',
      { cause: error },
    );
  }
  if (url.protocol !== 'mysql:') {
    throw new RuleReplayConfigurationError(
      `Expected a MySQL connection URL, received protocol "${url.protocol}".`,
    );
  }
  const unsafeOption = [...url.searchParams.keys()]
    .map(key => key.toLowerCase())
    .find(
      key =>
        key === 'multiplestatements' ||
        key === 'rowsasarray',
    );
  if (unsafeOption) {
    throw new RuleReplayConfigurationError(
      `The default MySQL client refuses connection option "${unsafeOption}". Multiple statements and array-shaped rows break the authoritative query boundary; provide a reviewed clientFactory instead.`,
    );
  }
  return connectionString;
};

export const defaultMySqlClientFactory: MySqlClientFactory =
  async connectionString => {
    const connection = await mysql.createConnection(
      validateDefaultMySqlConnectionString(
        connectionString,
      ),
    );
    return {
      async query<
        TRow extends Record<string, unknown>,
      >(
        text: string,
        values?: readonly MySqlValue[],
      ): Promise<MySqlQueryResult<TRow>> {
        const [result] = await connection.query<
          RowDataPacket[] | ResultSetHeader
        >(text, values ? [...values] : undefined);
        if (isResultSetHeader(result)) {
          return {
            rows: [],
            affectedRows: result.affectedRows,
            insertId: result.insertId,
            warningStatus: result.warningStatus,
          };
        }
        return {
          rows: result.map(row => ({
            ...row,
          })) as TRow[],
          affectedRows: 0,
          insertId: 0,
          warningStatus: 0,
        };
      },
      async end(): Promise<void> {
        await connection.end();
      },
    } satisfies MySqlClient;
  };

export const withMySqlClient = async <T>(
  connectionString: string,
  run: (client: MySqlClient) => Promise<T>,
  factory: MySqlClientFactory =
    defaultMySqlClientFactory,
): Promise<T> => {
  const client = await factory(connectionString);
  let outcome:
    | {
        status: 'fulfilled';
        value: T;
      }
    | {
        status: 'rejected';
        reason: unknown;
      };
  try {
    outcome = {
      status: 'fulfilled',
      value: await run(client),
    };
  } catch (error) {
    outcome = {
      status: 'rejected',
      reason: error,
    };
  }
  try {
    await client.end();
  } catch (endError) {
    if (outcome.status === 'rejected') {
      throw new AggregateError(
        [outcome.reason, endError],
        'MySQL operation failed and closing its connection also failed.',
      );
    }
    throw endError;
  }
  if (outcome.status === 'rejected') {
    throw outcome.reason;
  }
  return outcome.value;
};
