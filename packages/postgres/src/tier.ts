import { AsyncLocalStorage } from 'node:async_hooks';
import {
  RuleReplayConfigurationError,
  authority,
  defineTier,
} from '@rulereplay/core';
import type {
  Authority,
  Awaitable,
  LawCaseResult,
  RunContext,
  Tier,
  UnknownRecord,
} from '@rulereplay/core';
import type {
  DisposableDatabase,
  PostgresExecution,
  PostgresTierOptions,
} from './types.js';
import {
  assertAuthoritativeMigrationProof,
  proveDatabaseMigrations,
} from './migrations.js';
import {
  writePostgresInspectionManifest,
} from './inspection.js';

const storage = new AsyncLocalStorage<PostgresExecution<unknown>>();

export const currentPostgresExecution = <
  TDatabase = DisposableDatabase,
>(): PostgresExecution<TDatabase> => {
  const execution = storage.getStore();
  if (!execution) {
    throw new RuleReplayConfigurationError(
      'No PostgreSQL tier execution is active. Use this authority with postgres(...) or provide the database explicitly.',
    );
  }
  return execution as PostgresExecution<TDatabase>;
};

export const currentPostgresDatabase = <
  TDatabase = DisposableDatabase,
>(): TDatabase => currentPostgresExecution<TDatabase>().database;

const canDispose = (
  value: unknown,
): value is { dispose(): Awaitable<void> } =>
  value !== null &&
  typeof value === 'object' &&
  'dispose' in value &&
  typeof (value as { dispose?: unknown }).dispose === 'function';

export const postgres = <
  TWorld = unknown,
  TDatabase = DisposableDatabase,
>(
  options: PostgresTierOptions<TWorld, TDatabase>,
): Tier => {
  const metadata = new WeakMap<RunContext, UnknownRecord>();
  return defineTier({
    name: options.name ?? 'postgres',
    runs: options.runs,
    authoritative: true,
    setup: options.setup,
    teardown: options.teardown,
    async execute(input): Promise<LawCaseResult> {
      const world = input.world as TWorld;
      const database = await options.createDatabase({
        world,
        context: input.context,
      });
      const databaseName =
        database &&
        typeof database === 'object' &&
        'name' in database
          ? String(
              (database as { name?: unknown }).name ?? '',
            )
          : undefined;
      const embeddedMetadata =
        database &&
        typeof database === 'object' &&
        'metadata' in database &&
        (database as { metadata?: unknown }).metadata &&
        typeof (database as { metadata?: unknown }).metadata ===
          'object'
          ? ((database as { metadata: UnknownRecord }).metadata)
          : {};
      metadata.set(input.context, {
        ...(databaseName ? { databaseName } : {}),
        ...embeddedMetadata,
      });
      let failed = false;
      let primaryError: unknown;
      try {
        await options.migrate?.(database, input.context);
        if (options.migrationProof) {
          const proof = await proveDatabaseMigrations(
            database,
            input.context,
            options.migrationProof,
          );
          metadata.set(input.context, {
            ...(metadata.get(input.context) ?? {}),
            migrationProof: {
              current: proof.current,
              repositoryMigrations:
                proof.repository.ids.length,
              databaseMigrations: proof.database.length,
              repositoryHash: proof.repositoryHash,
              databaseHash: proof.databaseHash,
              checksumsVerified:
                proof.checksumsVerified,
            },
            migrationHash: proof.repositoryHash,
          });
          assertAuthoritativeMigrationProof(proof);
        }
        await options.verifyMigrations?.(database, input.context);
        await options.seed?.(database, world, input.context);
        const boundWorld = options.bindWorld
          ? await options.bindWorld(world, database, input.context)
          : world;
        const execution: PostgresExecution<TDatabase> = {
          database,
          lawId: input.context.lawId,
          tier: input.context.tier,
          seed: input.context.seed,
          run: input.context.run,
        };
        const result = await storage.run(
          execution as PostgresExecution<unknown>,
          () => input.execute(boundWorld),
        );
        const tierObservation = await options.observe?.(
          database,
          world,
          result,
          input.context,
        );
        if (tierObservation === undefined) return result;
        return {
          ...result,
          history: [
            ...(result.history ?? []),
            {
              type: 'postgres-observation',
              observation: tierObservation,
            },
          ],
        };
      } catch (error) {
        failed = true;
        primaryError = error;
        throw error;
      } finally {
        const cleanupErrors: Error[] = [];
        const recordCleanupError = (
          label: string,
          error: unknown,
        ): void => {
          const current =
            error instanceof Error
              ? error
              : new Error(String(error));
          cleanupErrors.push(
            new Error(`${label}: ${current.message}`, {
              cause: current,
            }),
          );
        };
        try {
          metadata.set(input.context, {
            ...(metadata.get(input.context) ?? {}),
            ...((await options.metadata?.(database)) ?? {}),
          });
        } catch (error) {
          recordCleanupError(
            'Collecting PostgreSQL tier metadata failed',
            error,
          );
        }
        let retained = false;
        const inspectionOptions =
          options.failureInspection ??
          (options.keepFailed ? {} : undefined);
        if (failed && inspectionOptions) {
          try {
            if (!databaseName) {
              throw new RuleReplayConfigurationError(
                'A failed PostgreSQL database requires a safe name before it can be retained for inspection.',
              );
            }
            const inspection =
              await writePostgresInspectionManifest(
                databaseName,
                input.context,
                inspectionOptions,
              );
            metadata.set(input.context, {
              ...(metadata.get(input.context) ?? {}),
              databaseInspection: {
                id: inspection.manifest.id,
                databaseName:
                  inspection.manifest.databaseName,
                manifestPath: inspection.path,
                retainedAt:
                  inspection.manifest.retainedAt,
                expiresAt:
                  inspection.manifest.expiresAt,
              },
            });
            retained = true;
          } catch (error) {
            recordCleanupError(
              'Retaining the failed PostgreSQL database for inspection failed',
              error,
            );
          }
        }
        if (!retained) {
          try {
            if (options.dispose) {
              await options.dispose(database, input.context);
            } else if (canDispose(database)) {
              await database.dispose();
            }
          } catch (error) {
            recordCleanupError(
              'Disposing the PostgreSQL test database failed',
              error,
            );
          }
        }
        if (cleanupErrors.length > 0) {
          if (primaryError instanceof Error) {
            const suppression = [
              'Suppressed PostgreSQL cleanup errors:',
              ...cleanupErrors.map(error => `- ${error.message}`),
            ].join('\n');
            const appendSuppression = (error: Error): void => {
              error.stack = [
                error.stack ?? error.message,
                suppression,
              ].join('\n');
            };
            appendSuppression(primaryError);
            if (
              primaryError.cause instanceof Error &&
              primaryError.cause !== primaryError
            ) {
              appendSuppression(primaryError.cause);
            }
          } else if (primaryError === undefined) {
            if (cleanupErrors.length === 1) {
              throw cleanupErrors[0];
            }
            throw new AggregateError(
              cleanupErrors,
              'Multiple PostgreSQL cleanup operations failed.',
            );
          }
        }
      }
    },
    metadata(context) {
      return {
        adapter: '@rulereplay/postgres',
        ...(context ? metadata.get(context) : {}),
      };
    },
  });
};

export const postgresTier = postgres;

export const postgresAuthority = <
  TWorld,
  TResult,
  TObservation = TResult,
  TDatabase = DisposableDatabase,
>(options: {
  name: string;
  run: (
    database: TDatabase,
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TResult>;
  observe?: (
    result: TResult,
    context: RunContext,
  ) => Awaitable<TObservation>;
}): Authority<TWorld, TResult> =>
  authority({
    name: options.name,
    run(world, context) {
      return options.run(
        currentPostgresDatabase<TDatabase>(),
        world,
        context,
      );
    },
    observe: options.observe as
      | ((
          result: TResult,
          context: RunContext,
        ) => Awaitable<unknown>)
      | undefined,
  });
