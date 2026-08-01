import pg from 'pg';
import type {
  PostgresClient,
  PostgresClientFactory,
  QueryResultLike,
} from './types.js';

const { Client } = pg;

export const defaultPostgresClientFactory: PostgresClientFactory =
  async connectionString => {
    const client = new Client({ connectionString });
    await client.connect();
    return {
      async query<TRow extends Record<string, unknown>>(
        text: string,
        values?: readonly unknown[],
      ): Promise<QueryResultLike<TRow>> {
        const result = await client.query(
          text,
          values ? [...values] : undefined,
        );
        return {
          rows: result.rows as TRow[],
          rowCount: result.rowCount,
        };
      },
      async end(): Promise<void> {
        await client.end();
      },
    } satisfies PostgresClient;
  };

export const withPostgresClient = async <T>(
  connectionString: string,
  run: (client: PostgresClient) => Promise<T>,
  factory: PostgresClientFactory = defaultPostgresClientFactory,
): Promise<T> => {
  const client = await factory(connectionString);
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};
