import {
  access,
} from 'node:fs/promises';
import {
  constants,
} from 'node:fs';
import {
  availableParallelism,
} from 'node:os';
import {
  dirname,
  join,
  resolve,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';
import {
  atomic,
  invariant,
  metamorph,
  parity,
  race,
  raceSchedule,
} from '@rulereplay/core';
import type {
  AnyLaw,
  AtomicAttempt,
  RaceOutcome,
  RunContext,
  Transform,
  UnknownRecord,
} from '@rulereplay/core';
import type {
  RemoteInvocationContext,
  RemoteLawManifest,
  RemoteProjectManifest,
} from '@rulereplay/protocol';
import { compileGenerator } from './generators.js';
import {
  PhpWorkerPool,
} from './pool.js';
import type {
  PhpWorkerPoolOptions,
} from './pool.js';
import type {
  PhpWorkerEventHandler,
} from './worker.js';
import { PhpProtocolError } from './errors.js';
import {
  RaceCaseCoordinator,
} from './race-coordinator.js';

export interface PhpProjectOptions {
  readonly project: string;
  readonly cwd?: string;
  readonly phpBinary?: string;
  readonly workerPath?: string;
  readonly workers?: number;
  readonly startupTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxMessageBytes?: number;
  readonly env?: NodeJS.ProcessEnv;
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};

const defaultWorkerPath = async (
  projectPath: string,
): Promise<string> => {
  let current = dirname(projectPath);
  while (true) {
    const candidate = join(
      current,
      'vendor',
      'bin',
      'rulereplay-worker',
    );
    if (await exists(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  const workspace = fileURLToPath(
    new URL(
      '../../../bindings/php/bin/rulereplay-worker',
      import.meta.url,
    ),
  );
  if (await exists(workspace)) return workspace;
  throw new PhpProtocolError(
    'Unable to find vendor/bin/rulereplay-worker. Install rulereplay/rulereplay or pass workerPath.',
  );
};

const remoteContext = (
  context: RunContext,
  contender?: number,
): RemoteInvocationContext => ({
  lawId: context.lawId,
  tier: context.tier,
  seed: context.seed,
  run: context.run,
  ...(context.path ? { path: context.path } : {}),
  ...(contender === undefined ? {} : { contender }),
});

const contextAffinity = (
  context: RunContext,
): string =>
  [
    context.lawId,
    context.tier,
    String(context.seed),
    String(context.run),
    context.path ?? '',
  ].join('\u0000');

const record = (
  value: unknown,
  label: string,
): Record<string, unknown> => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new PhpProtocolError(
      `PHP worker event ${label} must be a record.`,
    );
  }
  return value as Record<string, unknown>;
};

const errorPayload = (
  value: unknown,
): unknown => {
  if (value === undefined) return null;
  if (!(value instanceof Error)) return value;
  return {
    name: value.name,
    message: value.message,
    ...(value.stack ? { stack: value.stack } : {}),
  };
};

const attemptPayload = (
  attempt: AtomicAttempt<unknown>,
): Record<string, unknown> => ({
  failpoint: attempt.failpoint,
  hit: attempt.hit,
  returned: attempt.returned,
  ...(attempt.returned ? { result: attempt.result } : {}),
  ...(
    'error' in attempt
      ? { error: errorPayload(attempt.error) }
      : {}
  ),
  observation: attempt.observation,
});

const outcomePayload = (
  outcome: RaceOutcome,
): Record<string, unknown> =>
  outcome.status === 'fulfilled'
    ? {
        index: outcome.index,
        status: outcome.status,
        value: outcome.value ?? null,
      }
    : {
        index: outcome.index,
        status: outcome.status,
        reason: errorPayload(outcome.reason),
      };

const commonLawFields = (
  law: RemoteLawManifest,
  manifest: RemoteProjectManifest,
): {
  readonly id: string;
  readonly description?: string;
  readonly given: ReturnType<typeof compileGenerator>;
  readonly covers?: readonly string[];
  readonly tags?: readonly string[];
  readonly tiers?: RemoteLawManifest['tiers'];
  readonly source?: string;
  readonly behaviorFingerprint?: unknown;
} => ({
  id: law.id,
  given: compileGenerator(law.given),
  ...(law.description
    ? { description: law.description }
    : {}),
  ...(law.covers ? { covers: law.covers } : {}),
  ...(law.tags ? { tags: law.tags } : {}),
  ...(law.tiers ? { tiers: law.tiers } : {}),
  ...(law.source ? { source: law.source } : {}),
  ...(law.behaviorFingerprint === undefined
    ? {}
    : {
        behaviorFingerprint: {
          runtime: 'php',
          project: manifest.fingerprint,
          law: law.behaviorFingerprint,
        },
      }),
});

export class PhpProject {
  readonly laws: readonly AnyLaw[];
  readonly environment: Readonly<Record<string, unknown>>;
  private readonly raceCases = new RaceCaseCoordinator();

  private constructor(
    private readonly pool: PhpWorkerPool,
    readonly manifest: RemoteProjectManifest,
  ) {
    this.environment = Object.freeze({
      php: manifest.runtime.version,
      phpProtocolVersion: manifest.protocolVersion,
      phpProject: manifest.project,
      phpProjectFingerprint: manifest.fingerprint,
      ...(manifest.runtime.framework
        ? { phpFramework: manifest.runtime.framework }
        : {}),
    });
    this.laws = Object.freeze(
      manifest.laws.map(law =>
        this.proxyLaw(law),
      ),
    );
  }

  static async load(
    options: PhpProjectOptions,
  ): Promise<PhpProject> {
    const cwd = resolve(options.cwd ?? process.cwd());
    const projectPath = resolve(cwd, options.project);
    if (!(await exists(projectPath))) {
      throw new PhpProtocolError(
        `RuleReplay PHP project not found: ${projectPath}`,
      );
    }
    const configuredWorkers =
      options.workers ??
      Math.max(
        2,
        Math.min(4, availableParallelism()),
      );
    const requestTimeoutMs =
      options.requestTimeoutMs ?? 30_000;
    const workerPath = options.workerPath
      ? resolve(cwd, options.workerPath)
      : await defaultWorkerPath(projectPath);
    if (!(await exists(workerPath))) {
      throw new PhpProtocolError(
        `RuleReplay PHP worker not found: ${workerPath}`,
      );
    }
    const poolOptions: PhpWorkerPoolOptions = {
      phpBinary: options.phpBinary ?? 'php',
      workerPath,
      projectPath,
      cwd,
      workers: configuredWorkers,
      requestTimeoutMs,
      ...(options.startupTimeoutMs === undefined
        ? {}
        : { startupTimeoutMs: options.startupTimeoutMs }),
      ...(options.maxMessageBytes === undefined
        ? {}
        : { maxMessageBytes: options.maxMessageBytes }),
      ...(options.env ? { env: options.env } : {}),
    };
    const pool = new PhpWorkerPool(poolOptions);
    try {
      const manifest = await pool.start();
      const largestRace = Math.max(
        0,
        ...manifest.laws
          .filter(law => law.kind === 'race')
          .map(law =>
            law.kind === 'race'
              ? law.contenders.count
              : 0,
          ),
      );
      if (largestRace > pool.size) {
        throw new PhpProtocolError(
          `PHP project requires ${String(largestRace)} concurrent race workers, but the pool has ${String(pool.size)}. Increase workers.`,
        );
      }
      return new PhpProject(pool, manifest);
    } catch (error) {
      await pool.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.pool.close();
  }

  private eventHandler(
    context: RunContext,
    checkpoint?: (name: string) => Promise<void>,
  ): PhpWorkerEventHandler {
    return async (event, raw) => {
      const data = record(raw, event);
      if (event === 'probe.hit') {
        const name = data.name;
        if (typeof name !== 'string' || !name.trim()) {
          throw new PhpProtocolError(
            'PHP probe event requires a visible name.',
          );
        }
        const detail =
          data.data === undefined
            ? undefined
            : record(data.data, `${event}.data`);
        await context.probe.hit(
          name,
          detail as UnknownRecord | undefined,
        );
        return null;
      }
      if (event === 'race.checkpoint' && checkpoint) {
        const name = data.name;
        if (typeof name !== 'string' || !name.trim()) {
          throw new PhpProtocolError(
            'PHP race checkpoint requires a visible name.',
          );
        }
        await checkpoint(name);
        return null;
      }
      throw new PhpProtocolError(
        `PHP worker emitted unsupported event "${event}".`,
      );
    };
  }

  private invoke(
    law: RemoteLawManifest,
    callback: string,
    payload: Record<string, unknown>,
    context: RunContext,
    options: {
      readonly contender?: number;
      readonly checkpoint?: (
        name: string,
      ) => Promise<void>;
      readonly affinity?: string;
      readonly slot?: number;
    } = {},
  ): Promise<unknown> {
    return this.pool.invoke(
      {
        lawId: law.id,
        callback,
        payload,
        context: remoteContext(
          context,
          options.contender,
        ),
      },
      {
        affinity:
          options.affinity ?? contextAffinity(context),
        ...(options.slot === undefined
          ? {}
          : { slot: options.slot }),
        eventHandler: this.eventHandler(
          context,
          options.checkpoint,
        ),
        ...(context.signal
          ? { signal: context.signal }
          : {}),
      },
    );
  }

  private proxyLaw(law: RemoteLawManifest): AnyLaw {
    const common = commonLawFields(law, this.manifest);
    if (law.kind === 'invariant') {
      return invariant({
        ...common,
        run: (world, context) =>
          this.invoke(
            law,
            law.callbacks.run,
            { world },
            context,
          ),
        ...(law.callbacks.observe
          ? {
              observe: (result, context) =>
                this.invoke(
                  law,
                  law.callbacks.observe!,
                  { result },
                  context,
                ),
            }
          : {}),
        must: async ({
          world,
          result,
          observation,
          context,
        }) => {
          await this.invoke(
            law,
            law.callbacks.must,
            { world, result, observation },
            context,
          );
        },
      });
    }
    if (law.kind === 'metamorph') {
      const change: Transform<unknown> = Object.freeze({
        __ruleReplayTransform: true,
        name: law.transformations.join(' → '),
        names: Object.freeze([...law.transformations]),
        fingerprint: {
          runtime: 'php',
          project: this.manifest.fingerprint,
          callback: law.callbacks.change,
        },
        apply: async (
          world: unknown,
          context: RunContext,
        ) =>
          this.invoke(
            law,
            law.callbacks.change,
            { world },
            context,
          ),
      });
      return metamorph({
        ...common,
        change,
        run: (world, context) =>
          this.invoke(
            law,
            law.callbacks.run,
            { world },
            context,
          ),
        ...(law.callbacks.observe
          ? {
              observe: (result, context) =>
                this.invoke(
                  law,
                  law.callbacks.observe!,
                  { result },
                  context,
                ),
            }
          : {}),
        must: async context => {
          await this.invoke(
            law,
            law.callbacks.must,
            {
              world: context.world,
              changedWorld: context.changedWorld,
              beforeResult: context.beforeResult,
              afterResult: context.afterResult,
              before: context.before,
              after: context.after,
              transformations: [
                ...context.transformations,
              ],
            },
            context.context,
          );
        },
      });
    }
    if (law.kind === 'parity') {
      return parity({
        ...common,
        authorities: Object.fromEntries(
          Object.entries(law.authorities).map(
            ([name, callback]) => [
              name,
              (world: unknown, context: RunContext) =>
                this.invoke(
                  law,
                  callback,
                  { world },
                  context,
                  {
                    affinity: `${contextAffinity(
                      context,
                    )}\u0000authority\u0000${name}`,
                  },
                ),
            ],
          ),
        ),
        ...(law.callbacks.observe
          ? {
              observe: (result, context) =>
                this.invoke(
                  law,
                  law.callbacks.observe!,
                  { result },
                  context,
                ),
            }
          : {}),
        must: async context => {
          await this.invoke(
            law,
            law.callbacks.must,
            {
              world: context.world,
              results: { ...context.results },
              observations: {
                ...context.observations,
              },
            },
            context.context,
          );
        },
      });
    }
    if (law.kind === 'atomic') {
      return atomic({
        ...common,
        failAt: law.failAt,
        act: (world, context) =>
          this.invoke(
            law,
            law.callbacks.act,
            { world },
            context,
          ),
        observe: (world, context) =>
          this.invoke(
            law,
            law.callbacks.observe,
            { world },
            context,
          ),
        ...(law.callbacks.reset
          ? {
              reset: (
                world: unknown,
                context: RunContext,
              ) =>
                this.invoke(
                  law,
                  law.callbacks.reset!,
                  { world },
                  context,
                ),
            }
          : {}),
        must: async context => {
          await this.invoke(
            law,
            law.callbacks.must,
            {
              world: context.world,
              initial: context.initial,
              success: context.success,
              result: context.result,
              attempts: context.attempts.map(
                attemptPayload,
              ),
            },
            context.context,
          );
        },
      });
    }

    const schedule = law.schedule
      ? raceSchedule(law.schedule.turns, {
          name: law.schedule.name,
          timeoutMs: law.schedule.timeoutMs,
        })
      : undefined;
    return race({
      ...common,
      contenders: {
        count: law.contenders.count,
        act: async (world, context) => {
          const release = await this.raceCases.enter(
            context,
            law.contenders.count,
            context.contender,
          );
          try {
            return await this.invoke(
              law,
              law.callbacks.act,
              { world },
              context,
              {
                contender: context.contender,
                checkpoint: context.checkpoint,
                slot: context.contender,
              },
            );
          } finally {
            release();
          }
        },
        ...(law.contenders.isWinner
          ? {
              isWinner: async (outcome, context) => {
                const result = await this.invoke(
                  law,
                  law.contenders.isWinner!,
                  {
                    outcome: outcomePayload(outcome),
                  },
                  context,
                );
                if (typeof result !== 'boolean') {
                  throw new PhpProtocolError(
                    `PHP winner callback for "${law.id}" must return boolean.`,
                  );
                }
                return result;
              },
            }
          : {}),
      },
      ...(schedule ? { schedule } : {}),
      observe: (world, context) =>
        this.invoke(
          law,
          law.callbacks.observe,
          { world },
          context,
        ),
      must: async context => {
        await this.invoke(
          law,
          law.callbacks.must,
          {
            world: context.world,
            outcomes: context.outcomes.map(
              outcomePayload,
            ),
            winners: context.winners.map(
              outcomePayload,
            ),
            losers: context.losers.map(
              outcomePayload,
            ),
            observation: context.observation,
            ...(context.schedule
              ? { schedule: context.schedule }
              : {}),
          },
          context.context,
        );
      },
    });
  }

}

export const loadPhpProject = (
  options: PhpProjectOptions,
): Promise<PhpProject> => PhpProject.load(options);
