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
import {
  assertAuthoritativeMySqlMigrationProof,
  proveMySqlDatabaseMigrations,
} from './migrations.js';
import {
  writeMySqlInspectionManifest,
} from './inspection.js';
import {
  assertMySqlStorageEngineProof,
  proveMySqlStorageEngines,
} from './storage-engines.js';
import {
  assertAuthoritativeMySqlServerProof,
  proveMySqlServer,
} from './server.js';
import type {
  DisposableMySqlDatabase,
  MySqlExecution,
  MySqlTierOptions,
} from './types.js';

const storage =
  new AsyncLocalStorage<MySqlExecution<unknown>>();

export const currentMySqlExecution = <
  TDatabase = DisposableMySqlDatabase,
>(): MySqlExecution<TDatabase> => {
  const execution = storage.getStore();
  if (!execution) {
    throw new RuleReplayConfigurationError(
      'No MySQL tier execution is active. Use this authority with mysql(...) or provide the database explicitly.',
    );
  }
  return execution as MySqlExecution<TDatabase>;
};

export const currentMySqlDatabase = <
  TDatabase = DisposableMySqlDatabase,
>(): TDatabase => {
  const execution =
    currentMySqlExecution<TDatabase>();
  execution.boundaryAccesses += 1;
  return execution.database;
};

const canDispose = (
  value: unknown,
): value is { dispose(): Awaitable<void> } =>
  value !== null &&
  typeof value === 'object' &&
  'dispose' in value &&
  typeof (value as { dispose?: unknown }).dispose ===
    'function';

const executionOutcome = async (
  run: () => Promise<LawCaseResult>,
): Promise<
  | {
      status: 'fulfilled';
      value: LawCaseResult;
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
};

export const mysql = <
  TWorld = unknown,
  TDatabase = DisposableMySqlDatabase,
>(
  options: MySqlTierOptions<TWorld, TDatabase>,
): Tier => {
  const metadata = new WeakMap<
    RunContext,
    UnknownRecord
  >();
  return defineTier({
    name: options.name ?? 'mysql',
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
              Reflect.get(database, 'name') ?? '',
            )
          : undefined;
      const embeddedMetadata =
        database &&
        typeof database === 'object' &&
        'metadata' in database &&
        Reflect.get(database, 'metadata') &&
        typeof Reflect.get(database, 'metadata') ===
          'object'
          ? (Reflect.get(
              database,
              'metadata',
            ) as UnknownRecord)
          : {};
      metadata.set(input.context, {
        ...(databaseName ? { databaseName } : {}),
        ...embeddedMetadata,
      });
      let failed = false;
      let primaryError: unknown;
      try {
        if (options.serverProof !== false) {
          const proof = await proveMySqlServer(
            database,
            input.context,
            options.serverProof,
          );
          metadata.set(input.context, {
            ...(metadata.get(input.context) ?? {}),
            serverProof: proof,
            serverVersion: proof.version,
          });
          assertAuthoritativeMySqlServerProof(
            proof,
          );
        }
        await options.migrate?.(
          database,
          input.context,
        );
        if (options.migrationProof) {
          const proof =
            await proveMySqlDatabaseMigrations(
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
              databaseMigrations:
                proof.database.length,
              repositoryHash: proof.repositoryHash,
              databaseHash: proof.databaseHash,
              checksumsVerified:
                proof.checksumsVerified,
            },
            migrationHash: proof.repositoryHash,
          });
          assertAuthoritativeMySqlMigrationProof(
            proof,
          );
        }
        await options.verifyMigrations?.(
          database,
          input.context,
        );
        if (options.storageEngineProof !== false) {
          const proof = await proveMySqlStorageEngines(
            database,
            input.context,
            options.storageEngineProof,
          );
          metadata.set(input.context, {
            ...(metadata.get(input.context) ?? {}),
            storageEngineProof: {
              current: proof.current,
              databaseName: proof.databaseName,
              tables: proof.tables,
              missing: proof.missing,
              nonTransactional:
                proof.nonTransactional,
            },
          });
          assertMySqlStorageEngineProof(proof);
        }
        await options.seed?.(
          database,
          world,
          input.context,
        );
        const boundWorld = options.bindWorld
          ? await options.bindWorld(
              world,
              database,
              input.context,
            )
          : world;
        const execution: MySqlExecution<TDatabase> = {
          database,
          lawId: input.context.lawId,
          tier: input.context.tier,
          seed: input.context.seed,
          run: input.context.run,
          boundaryAccesses: 0,
        };
        const outcome = await storage.run(
          execution as MySqlExecution<unknown>,
          () =>
            executionOutcome(() =>
              input.execute(boundWorld),
            ),
        );
        metadata.set(input.context, {
          ...(metadata.get(input.context) ?? {}),
          boundaryAccesses:
            execution.boundaryAccesses,
        });
        if (execution.boundaryAccesses === 0) {
          const boundaryError =
            new RuleReplayConfigurationError(
              `MySQL tier for law "${input.law.id}" did not exercise its database boundary. Use mysqlAuthority() or currentMySqlDatabase() in this law.`,
            );
          if (outcome.status === 'rejected') {
            throw new AggregateError(
              [outcome.reason, boundaryError],
              `Law "${input.law.id}" failed without exercising its MySQL database boundary.`,
            );
          }
          throw boundaryError;
        }
        if (outcome.status === 'rejected') {
          throw outcome.reason;
        }
        const tierObservation =
          await options.observe?.(
            database,
            world,
            outcome.value,
            input.context,
          );
        if (tierObservation === undefined) {
          return outcome.value;
        }
        return {
          ...outcome.value,
          history: [
            ...(outcome.value.history ?? []),
            {
              type: 'mysql-observation',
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
            ...((await options.metadata?.(
              database,
            )) ?? {}),
          });
        } catch (error) {
          recordCleanupError(
            'Collecting MySQL tier metadata failed',
            error,
          );
        }
        let retained = false;
        if (failed && options.failureInspection) {
          try {
            if (!databaseName) {
              throw new RuleReplayConfigurationError(
                'A failed MySQL database requires a safe name before it can be retained for inspection.',
              );
            }
            const inspection =
              await writeMySqlInspectionManifest(
                databaseName,
                input.context,
                options.failureInspection,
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
              'Retaining the failed MySQL database for inspection failed',
              error,
            );
          }
        }
        if (!retained) {
          try {
            if (options.dispose) {
              await options.dispose(
                database,
                input.context,
              );
            } else if (canDispose(database)) {
              await database.dispose();
            }
          } catch (error) {
            recordCleanupError(
              'Disposing the MySQL test database failed',
              error,
            );
          }
        }
        if (cleanupErrors.length > 0) {
          if (primaryError !== undefined) {
            throw new AggregateError(
              [primaryError, ...cleanupErrors],
              'MySQL tier execution failed and cleanup also failed.',
            );
          } else {
            if (cleanupErrors.length === 1) {
              throw cleanupErrors[0];
            }
            throw new AggregateError(
              cleanupErrors,
              'Multiple MySQL cleanup operations failed.',
            );
          }
        }
      }
    },
    metadata(context) {
      return {
        adapter: '@rulereplay/mysql',
        ...(context ? metadata.get(context) : {}),
      };
    },
  });
};

export const mysqlTier = mysql;

export const mysqlAuthority = <
  TWorld,
  TResult,
  TObservation = TResult,
  TDatabase = DisposableMySqlDatabase,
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
        currentMySqlDatabase<TDatabase>(),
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
