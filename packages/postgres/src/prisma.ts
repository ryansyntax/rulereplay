import {
  authority,
} from '@rulereplay/core';
import type {
  Authority,
  Awaitable,
  RunContext,
} from '@rulereplay/core';
import {
  currentPostgresDatabase,
} from './tier.js';
import type { DisposableDatabase } from './types.js';

export interface PrismaClientLike {
  $connect?: () => Awaitable<void>;
  $disconnect?: () => Awaitable<void>;
}

export const withPrismaClient = async <
  TClient extends PrismaClientLike,
  TResult,
>(
  create: (connectionString: string) => Awaitable<TClient>,
  connectionString: string,
  run: (client: TClient) => Awaitable<TResult>,
): Promise<TResult> => {
  const client = await create(connectionString);
  try {
    await client.$connect?.();
    return await run(client);
  } finally {
    await client.$disconnect?.();
  }
};

export const prismaAuthority = <
  TWorld,
  TClient extends PrismaClientLike,
  TResult,
  TObservation = TResult,
>(options: {
  name?: string;
  create: (connectionString: string) => Awaitable<TClient>;
  run: (
    client: TClient,
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TResult>;
  observe?: (
    result: TResult,
    context: RunContext,
  ) => Awaitable<TObservation>;
}): Authority<TWorld, TResult> =>
  authority({
    name: options.name ?? 'prisma',
    run(world, context) {
      const database =
        currentPostgresDatabase<DisposableDatabase>();
      return withPrismaClient(
        options.create,
        database.connectionString,
        client => options.run(client, world, context),
      );
    },
    observe: options.observe as
      | ((
          result: TResult,
          context: RunContext,
        ) => Awaitable<unknown>)
      | undefined,
  });

export const prismaSeed = <
  TWorld,
  TClient extends PrismaClientLike,
>(
  create: (connectionString: string) => Awaitable<TClient>,
  seed: (
    client: TClient,
    world: TWorld,
    context: RunContext,
  ) => Awaitable<void>,
): ((
  database: DisposableDatabase,
  world: TWorld,
  context: RunContext,
) => Promise<void>) =>
  async (database, world, context) => {
    await withPrismaClient(
      create,
      database.connectionString,
      client => seed(client, world, context),
    );
  };
