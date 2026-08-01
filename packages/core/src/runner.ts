import * as fc from 'fast-check';
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { asAuthorityFunction } from './authorities.js';
import { FileCache, NullCache } from './cache.js';
import type { CacheStore } from './cache.js';
import {
  createDeterministicCache,
} from './cache-namespaces.js';
import { cloneWorld } from './clone.js';
import {
  defaultConfig,
  defineConfig,
  resolveConfigPaths,
} from './config.js';
import type {
  RuleReplayConfig,
  RuleReplayConfigInput,
} from './config.js';
import {
  RuleReplayConfigurationError,
  RuleReplayLawFailure,
  toError,
} from './errors.js';
import {
  createFindingEvidence,
  failureIdentityFor,
  failureIdentityMatches,
} from './finding-evidence.js';
import { contentHash } from './hash.js';
import {
  defaultWinner,
} from './relations.js';
import {
  createLawRunMetrics,
  skippedLawRunMetrics,
} from './metrics.js';
import {
  DeterministicRaceScheduler,
  raceScheduleFromHistory,
  raceScheduleHistory,
} from './race-schedule.js';
import {
  FailpointProbe,
  noopRuleReplayProbe,
} from './probe.js';
import {
  promotionPlan,
} from './promotion.js';
import type {
  PromotionPlan,
  PromotionPlanTier,
} from './promotion.js';
import {
  defaultEnvironment,
  redactReceiptValue,
  ReceiptStore,
} from './receipts.js';
import {
  CURRENT_RECEIPT_VERSION,
} from './receipt-schema.js';
import {
  fastCheckShrinkProvenance,
  singleCaseShrinkProvenance,
} from './shrink.js';
import { pure } from './tiers.js';
import {
  worldDisplayFields,
} from './worlds.js';
import type {
  AnyLaw,
  Assertion,
  AtomicContext,
  Change,
  EnvironmentMetadata,
  FailureIdentity,
  Finding,
  FindingShrinkAttempt,
  FindingTierExecution,
  Given,
  LawCaseResult,
  LawRunResult,
  MetamorphContext,
  RaceOutcome,
  Receipt,
  Relation,
  RunContext,
  RunEventListener,
  ShrinkProvenance,
  Tier,
  TierName,
  Transform,
  UnknownRecord,
} from './types.js';

class CaseFailure extends Error {
  constructor(
    readonly original: Error,
    readonly result: LawCaseResult,
    readonly context: RunContext,
  ) {
    super(original.message, { cause: original });
    this.name = original.name;
    this.stack = original.stack;
  }
}

const caseFailureFrom = (
  error: Error,
): CaseFailure | undefined => {
  if (error instanceof CaseFailure) return error;
  if (error instanceof AggregateError) {
    for (const nested of error.errors) {
      const match = caseFailureFrom(toError(nested));
      if (match) return match;
    }
  }
  return undefined;
};

const isRelation = <T>(
  assertion: Assertion<T>,
): assertion is Relation<T> =>
  typeof assertion === 'object' &&
  assertion !== null &&
  '__ruleReplayRelation' in assertion;

const assert = async <T>(
  assertion: Assertion<T>,
  context: T,
): Promise<void> => {
  if (isRelation(assertion)) {
    await assertion.check(context);
  } else {
    await assertion(context);
  }
};

const isTransform = <T>(change: Change<T>): change is Transform<T> =>
  typeof change === 'object' &&
  change !== null &&
  '__ruleReplayTransform' in change;

const observe = async (
  observer:
    | ((result: any, context: RunContext) => unknown)
    | undefined,
  result: unknown,
  context: RunContext,
): Promise<unknown> =>
  observer ? observer(result, context) : result;

const freshWorld = async <T>(
  law: AnyLaw,
  original: T,
  context: RunContext,
): Promise<T> => {
  if (law.kind === 'atomic' && law.reset) {
    return law.reset(original, context) as Promise<T>;
  }
  if (law.kind === 'atomic' && law.clone) {
    return law.clone(original) as Promise<T>;
  }
  return cloneWorld(original);
};

export const executeLawCase = async (
  law: AnyLaw,
  world: unknown,
  context: RunContext,
): Promise<LawCaseResult> => {
  let captured: LawCaseResult = {
    world,
    observations: {},
  };
  try {
    switch (law.kind) {
      case 'invariant': {
        const result = await law.run(world, context);
        const observation = await observe(
          law.observe,
          result,
          context,
        );
        captured = {
          world,
          results: result,
          observations: observation,
        };
        await assert(law.must, {
          world,
          result,
          observation,
          context,
        });
        return captured;
      }
      case 'metamorph': {
        const beforeWorld = cloneWorld(world);
        const changeWorld = cloneWorld(world);
        const transformations = isTransform(law.change)
          ? law.change.names
          : [law.change.name || 'anonymous transformation'];
        const changedWorld = isTransform(law.change)
          ? await law.change.apply(changeWorld, context)
          : await law.change(changeWorld, context);
        const [beforeResult, afterResult] = await Promise.all([
          law.run(beforeWorld, context),
          law.run(changedWorld, context),
        ]);
        const [before, after] = await Promise.all([
          observe(law.observe, beforeResult, context),
          observe(law.observe, afterResult, context),
        ]);
        captured = {
          world,
          results: { before: beforeResult, after: afterResult },
          observations: { before, after },
          transformations,
          changedWorld,
        };
        const relationContext: MetamorphContext<
          unknown,
          unknown,
          unknown
        > = {
          world,
          changedWorld,
          beforeResult,
          afterResult,
          before,
          after,
          transformations,
          context,
        };
        await assert(law.must, relationContext);
        return captured;
      }
      case 'parity': {
        const entries = Object.entries(law.authorities);
        const settled = await Promise.allSettled(
          entries.map(async ([name, input]) => {
            const current = asAuthorityFunction(input);
            const authorityWorld = law.clone
              ? await law.clone(world)
              : cloneWorld(world);
            const result = await current.run(
              authorityWorld,
              context,
            );
            const observation = law.observe
              ? await law.observe(result, context)
              : current.observe
                ? await current.observe(result, context)
                : result;
            return [name, result, observation] as const;
          }),
        );
        const pairs = settled.flatMap(outcome =>
          outcome.status === 'fulfilled'
            ? [outcome.value]
            : [],
        );
        const results = Object.fromEntries(
          pairs.map(([name, result]) => [name, result]),
        );
        const observations = Object.fromEntries(
          pairs.map(([name, , observation]) => [
            name,
            observation,
          ]),
        );
        captured = { world, results, observations };
        const rejected = settled.find(
          outcome => outcome.status === 'rejected',
        );
        if (rejected?.status === 'rejected') {
          throw rejected.reason;
        }
        await assert(law.must, {
          world,
          results,
          observations,
          context,
        });
        return captured;
      }
      case 'atomic': {
        const initialWorld = await freshWorld(law, world, context);
        const initial = await law.observe(initialWorld, context);
        const successWorld = initialWorld;
        const result = await law.act(successWorld, context);
        const success = await law.observe(successWorld, context);
        const attempts = [];
        const history: UnknownRecord[] = [];
        for (const failpoint of law.failAt) {
          const attemptWorld = await freshWorld(law, world, context);
          const probe = new FailpointProbe(failpoint);
          let error: unknown;
          let attemptResult: unknown;
          let returned = false;
          try {
            attemptResult = await law.act(attemptWorld, {
              ...context,
              probe,
            });
            returned = true;
          } catch (caught) {
            error = caught;
          }
          const attemptObservation = await law.observe(
            attemptWorld,
            context,
          );
          const recordedError =
            error === undefined
              ? undefined
              : toError(error);
          attempts.push({
            failpoint,
            hit: probe.reached(failpoint),
            returned,
            ...(returned ? { result: attemptResult } : {}),
            ...(recordedError === undefined
              ? {}
              : {
                  error: {
                    name: recordedError.name,
                    message: recordedError.message,
                    ...(recordedError.stack
                      ? { stack: recordedError.stack }
                      : {}),
                  },
                }),
            observation: attemptObservation,
          });
          history.push(
            ...probe.hits.map(hit => ({
              type: 'probe',
              failpoint: hit.name,
              data: hit.data,
              at: hit.at,
            })),
          );
        }
        captured = {
          world,
          results: { result, attempts },
          observations: { initial, success, attempts },
          history,
        };
        const relationContext: AtomicContext<unknown, unknown> = {
          world,
          initial,
          success,
          result,
          attempts,
          context,
        };
        await assert(law.must, relationContext);
        return captured;
      }
      case 'race': {
        const generatedWorld = cloneWorld(world);
        const count =
          typeof law.contenders.count === 'function'
            ? law.contenders.count(world)
            : law.contenders.count;
        if (!Number.isInteger(count) || count < 2) {
          throw new Error(
            `Race "${law.id}" generated an invalid contender count: ${count}.`,
          );
        }
        const configuredSchedule =
          typeof law.schedule === 'function'
            ? law.schedule(world, count)
            : law.schedule;
        const scheduler = configuredSchedule
          ? new DeterministicRaceScheduler(
              configuredSchedule,
              count,
            )
          : undefined;
        let release!: () => void;
        const start = new Promise<void>(resolve => {
          release = resolve;
        });
        const operations = Array.from(
          { length: count },
          async (_, index) => {
            await start;
            try {
              return await law.contenders.act(world, {
                ...context,
                contender: index,
                start,
                checkpoint: scheduler
                  ? (name, metadata) =>
                      scheduler.checkpoint(
                        index,
                        name,
                        metadata,
                      )
                  : async () => {},
              });
            } finally {
              scheduler?.complete(index);
            }
          },
        );
        release();
        const settled = await Promise.allSettled(operations);
        const outcomes: RaceOutcome[] = settled.map(
          (outcome, index) =>
            outcome.status === 'fulfilled'
              ? {
                  index,
                  status: 'fulfilled',
                  value: outcome.value,
                }
              : {
                  index,
                  status: 'rejected',
                  reason: outcome.reason,
                },
        );
        const isWinner =
          law.contenders.isWinner ?? defaultWinner;
        const winnerDecisions = await Promise.all(
          outcomes.map(outcome =>
            isWinner(outcome, context),
          ),
        );
        const winners = outcomes.filter(
          (_outcome, index) =>
            winnerDecisions[index] === true,
        );
        const losers = outcomes.filter(
          (_outcome, index) =>
            winnerDecisions[index] !== true,
        );
        const observation = await law.observe(world, context);
        const scheduleEvidence = scheduler?.evidence();
        const history: UnknownRecord[] = [
          ...(scheduleEvidence
            ? [raceScheduleHistory(scheduleEvidence)]
            : []),
          ...(scheduler?.history() ?? []),
          ...outcomes.map(outcome => {
            if (outcome.status === 'fulfilled') {
              return {
                type: 'contender',
                contender: outcome.index,
                status: outcome.status,
                value: outcome.value,
              };
            }
            const reason = toError(outcome.reason);
            return {
              type: 'contender',
              contender: outcome.index,
              status: outcome.status,
              reason: {
                name: reason.name,
                message: reason.message,
                ...(reason.stack
                  ? { stack: reason.stack }
                  : {}),
              },
            };
          }),
        ];
        captured = {
          world: generatedWorld,
          results: outcomes,
          observations: observation,
          history,
        };
        scheduler?.assertComplete();
        await assert(law.must, {
          world,
          outcomes,
          winners,
          losers,
          observation,
          ...(scheduleEvidence
            ? { schedule: scheduleEvidence }
            : {}),
          context,
        });
        return captured;
      }
    }
  } catch (error) {
    throw new CaseFailure(toError(error), captured, context);
  }
};

const randomSeed = (): number =>
  randomBytes(4).readUInt32LE(0) & 0x7fffffff;

const isArbitrary = <T>(
  given: Given<T>,
): given is fc.Arbitrary<T> =>
  typeof given === 'object' &&
  given !== null &&
  'generate' in given &&
  'canShrinkWithoutContext' in given;

const arbitrarySourceFingerprint = (
  arbitrary: fc.Arbitrary<unknown>,
): unknown => {
  const references = new Map<object, number>();
  let nextReference = 0;

  const propertyKey = (key: PropertyKey): string =>
    typeof key === 'symbol'
      ? `symbol:${Symbol.keyFor(key) ?? ''}:${key.description ?? ''}`
      : `${typeof key}:${key}`;

  const visit = (value: unknown): unknown => {
    if (
      value === null ||
      (typeof value !== 'object' &&
        typeof value !== 'function')
    ) {
      if (typeof value === 'symbol') {
        return {
          type: 'symbol',
          globalKey: Symbol.keyFor(value),
          description: value.description,
        };
      }
      return value;
    }

    if (typeof value === 'function') {
      return {
        type: 'function',
        source: String(value),
      };
    }

    const knownReference = references.get(value);
    if (knownReference !== undefined) {
      return {
        type: 'reference',
        reference: knownReference,
      };
    }

    const reference = nextReference;
    nextReference += 1;
    references.set(value, reference);

    const prototype = Object.getPrototypeOf(value) as
      | { constructor?: { name?: string } }
      | null;
    const properties = Reflect.ownKeys(value)
      .sort((left, right) =>
        propertyKey(left).localeCompare(propertyKey(right)),
      )
      .map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(
          value,
          key,
        );
        if (!descriptor) {
          throw new TypeError(
            'Unable to fingerprint an arbitrary property.',
          );
        }
        const common = {
          key: propertyKey(key),
          enumerable: descriptor.enumerable ?? false,
          configurable: descriptor.configurable ?? false,
        };
        if ('value' in descriptor) {
          return {
            ...common,
            kind: 'data',
            writable: descriptor.writable ?? false,
            value: visit(descriptor.value),
          };
        }
        return {
          ...common,
          kind: 'accessor',
          get:
            descriptor.get === undefined
              ? undefined
              : String(descriptor.get),
          set:
            descriptor.set === undefined
              ? undefined
              : String(descriptor.set),
        };
      });

    return {
      type: 'object',
      reference,
      constructor: prototype?.constructor?.name ?? null,
      properties,
    };
  };

  return visit(arbitrary);
};

const makeContext = (
  law: AnyLaw,
  tier: Tier,
  seed: number,
  run: number,
  path?: string,
): RunContext => ({
  lawId: law.id,
  tier: tier.name,
  seed,
  run,
  ...(path ? { path } : {}),
  probe: noopRuleReplayProbe,
});

const executeThroughTier = async (
  law: AnyLaw,
  tier: Tier,
  world: unknown,
  context: RunContext,
): Promise<LawCaseResult> => {
  const execute = (worldOverride?: unknown) =>
    executeLawCase(
      law,
      worldOverride === undefined ? world : worldOverride,
      context,
    );
  return tier.execute
    ? tier.execute({ law, world, context, execute })
    : execute();
};

const resolveGiven = async (
  given: Given<unknown>,
  context: RunContext,
): Promise<unknown> => {
  if (typeof given === 'function') return given(context);
  return cloneWorld(given);
};

const lawSourceFingerprint = (law: AnyLaw): unknown => {
  const assertion =
    typeof law.must === 'function'
      ? String(law.must)
      : {
          name: law.must.name,
          fingerprint: law.must.fingerprint,
          check: String(law.must.check),
        };
  const given =
    typeof law.given === 'function'
      ? String(law.given)
      : isArbitrary(law.given)
        ? arbitrarySourceFingerprint(law.given)
        : law.given;
  const common = {
    kind: law.kind,
    id: law.id,
    given,
    must: assertion,
    source: law.source,
    behaviorFingerprint: law.behaviorFingerprint,
  };
  switch (law.kind) {
    case 'invariant':
      return { ...common, run: String(law.run), observe: String(law.observe) };
    case 'metamorph':
      return {
        ...common,
        change:
          typeof law.change === 'function'
            ? String(law.change)
            : {
                name: law.change.name,
                names: law.change.names,
                fingerprint: law.change.fingerprint,
                apply: String(law.change.apply),
              },
        run: String(law.run),
        observe: String(law.observe),
      };
    case 'parity':
      return {
        ...common,
        authorities: Object.fromEntries(
          Object.entries(law.authorities).map(([name, value]) => [
            name,
            typeof value === 'function'
              ? String(value)
              : {
                  name: value.name,
                  run: String(value.run),
                  observe: String(value.observe),
                },
          ]),
        ),
        clone: String(law.clone),
        observe: String(law.observe),
        comparison: law.comparison,
      };
    case 'atomic':
      return {
        ...common,
        act: String(law.act),
        observe: String(law.observe),
        failAt: law.failAt,
      };
    case 'race':
      return {
        ...common,
        contenders: String(law.contenders.act),
        schedule:
          typeof law.schedule === 'function'
            ? String(law.schedule)
            : law.schedule,
        observe: String(law.observe),
      };
  }
};

export interface RunLawOptions {
  tier?: Tier;
  runs?: number;
  seed?: number;
  path?: string;
  config?: RuleReplayConfig | RuleReplayConfigInput;
  cache?: CacheStore | false;
  receipts?: ReceiptStore | false;
  listener?: RunEventListener;
  throwOnFailure?: boolean;
  environment?: UnknownRecord;
  captureCaseResult?: boolean;
  findingEvidence?: {
    readonly runId?: string;
    readonly plan?: string;
    readonly tiers?: readonly FindingTierExecution[];
  };
}

interface FailureDetails {
  error: Error;
  world: unknown;
  result: LawCaseResult;
  context: RunContext;
  seed: number;
  path: string;
  shrink: ShrinkProvenance;
  attemptedShrinks: number | null;
  rejectedDifferentFailure: number | null;
  shrinkAttempts: readonly FindingShrinkAttempt[];
  originalResult?: LawCaseResult;
}

const createRunId = (): string =>
  `run-${randomBytes(12).toString('hex')}`;

const findingEvidenceForRun = (
  evidence: RunLawOptions['findingEvidence'],
): NonNullable<RunLawOptions['findingEvidence']> => ({
  ...evidence,
  runId: evidence?.runId ?? createRunId(),
});

const receiptFromFailure = (
  law: AnyLaw,
  tier: Tier,
  failure: FailureDetails,
  environment: EnvironmentMetadata,
  run: {
    readonly requestedRuns: number;
    readonly executedCases: number;
    readonly successfulCases: number;
  },
  findingEvidence: RunLawOptions['findingEvidence'],
): Omit<Receipt, 'id' | 'replay' | 'createdAt' | 'receiptVersion'> => ({
  lawId: law.id,
  lawKind: law.kind,
  ...(law.description ? { description: law.description } : {}),
  tier: tier.name,
  seed: failure.seed,
  path: failure.path,
  shrinkCount: failure.shrink.count,
  shrink: failure.shrink,
  world: failure.world,
  observations: failure.result.observations,
  history: failure.result.history ?? [],
  ...(failure.result.transformations
    ? { transformations: failure.result.transformations }
    : {}),
  error: {
    name: failure.error.name,
    message: failure.error.message,
    ...(failure.error.stack ? { stack: failure.error.stack } : {}),
  },
  environment,
  evidence: createFindingEvidence({
    law,
    error: failure.error,
    result: failure.result,
    ...(failure.originalResult
      ? { originalResult: failure.originalResult }
      : {}),
    originalWorld:
      failure.shrink.initial?.world ?? failure.world,
    minimalWorld: failure.world,
    environment,
    attemptedShrinks: failure.attemptedShrinks,
    acceptedShrinks: failure.shrink.count,
    rejectedDifferentFailure:
      failure.rejectedDifferentFailure,
    shrinkAttempts: failure.shrinkAttempts,
    requestedRuns: run.requestedRuns,
    executedCases: run.executedCases,
    successfulCases: run.successfulCases,
    caseIndex: failure.context.run,
    ...(findingEvidence?.runId
      ? { runId: findingEvidence.runId }
      : {}),
    ...(findingEvidence?.plan
      ? { executionPlan: findingEvidence.plan }
      : {}),
    tierExecutions:
      findingEvidence?.tiers?.map(entry =>
        entry.tier === tier.name
          ? {
              ...entry,
              status: 'failed' as const,
              detail: `The contradiction was recorded at the ${String(
                tier.name,
              )} tier.`,
            }
          : entry,
      ) ?? [
        {
          tier: tier.name,
          status: 'failed',
          authoritative: tier.authoritative === true,
          detail: `The contradiction was recorded at the ${String(
            tier.name,
          )} tier.`,
        },
      ],
    displayFields: worldDisplayFields(law.given),
  }),
  ...(law.tags ? { tags: law.tags } : {}),
  ...(law.covers ? { covers: law.covers } : {}),
});

const normalizedConfig = (
  input: RunLawOptions['config'],
): RuleReplayConfig => {
  if (!input) return resolveConfigPaths(defaultConfig);
  return resolveConfigPaths(
    defineConfig(input as RuleReplayConfigInput),
  );
};

export const runLaw = async (
  law: AnyLaw,
  options: RunLawOptions = {},
): Promise<LawRunResult> => {
  const findingEvidence = findingEvidenceForRun(
    options.findingEvidence,
  );
  const config = normalizedConfig(options.config);
  const tier =
    options.tier ??
    pure({
      runs:
        options.runs ??
        law.tiers?.pure?.runs ??
        config.runs.pure,
    });
  const runs =
    options.runs ??
    tier.runs ??
    law.tiers?.[tier.name]?.runs ??
    config.runs[tier.name] ??
    1;
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(
      `Law "${law.id}" requires a positive integer run count; received ${runs}.`,
    );
  }
  const seed = options.seed ?? randomSeed();
  if (!Number.isInteger(seed)) {
    throw new Error(
      `Law "${law.id}" requires an integer seed; received ${seed}.`,
    );
  }
  const start = performance.now();
  const cacheEnabled =
    options.cache !== false &&
    config.performance.cache &&
    tier.name === 'pure' &&
    law.behaviorFingerprint !== undefined &&
    tier.behaviorFingerprint !== undefined;
  const cache: CacheStore =
    !cacheEnabled
      ? new NullCache()
      : options.cache
        ? options.cache
        : new FileCache(config.cacheDirectory);
  const lawFingerprint = cacheEnabled
    ? contentHash(lawSourceFingerprint(law))
    : 'cache-disabled';
  const tierFingerprint = cacheEnabled
    ? contentHash({
        name: tier.name,
        authoritative: tier.authoritative,
        behaviorFingerprint: tier.behaviorFingerprint,
        setup: String(tier.setup),
        execute: String(tier.execute),
        teardown: String(tier.teardown),
        metadata: String(tier.metadata),
      })
    : 'cache-disabled';
  const deterministicCache = createDeterministicCache(cache, {
    packageVersion: config.packageVersion,
    configuration: {
      failClosed: config.failClosed,
      runs: config.runs,
      performance: config.performance,
      postgres: config.postgres,
      criticalTags: config.criticalTags,
    },
    ...(config.schemaHash
      ? { schemaHash: config.schemaHash }
      : {}),
    ...(config.migrationHash
      ? { migrationHash: config.migrationHash }
      : {}),
  });
  const successKey = {
    lawFingerprint,
    tierFingerprint,
    tier: tier.name,
    runs,
    seed,
    ...(options.path ? { path: options.path } : {}),
  };
  await options.listener?.({
    type: 'law:start',
    law,
    data: { tier: tier.name, runs, seed },
  });
  let cached:
    | {
        passed: true;
      }
    | undefined;
  try {
    cached =
      await deterministicCache.knownSuccesses.get(successKey);
  } catch {
    // Known-success caching is an optional optimization. A backend outage
    // must degrade to execution, never replace the law's semantic result.
  }
  if (cached?.passed) {
    const durationMs = performance.now() - start;
    const result: LawRunResult = {
      law,
      tier: tier.name,
      status: 'cached',
      runs,
      durationMs,
      seed,
      metrics: createLawRunMetrics({
        requestedRuns: runs,
        executedCases: 0,
        successfulCases: 0,
        totalDurationMs: durationMs,
        setupDurationMs: 0,
        executionDurationMs: 0,
        teardownDurationMs: 0,
        shrinkDurationMs: 0,
        cacheEnabled,
        cacheLookups: cacheEnabled ? 1 : 0,
        cacheHits: cacheEnabled ? 1 : 0,
      }),
      cacheHit: true,
    };
    await options.listener?.({ type: 'law:pass', law, result });
    return result;
  }

  let failure: FailureDetails | undefined;
  let completedRuns = 0;
  let executedCases = 0;
  let setupDurationMs = 0;
  let executionDurationMs = 0;
  let teardownDurationMs = 0;
  let lastContext: RunContext | undefined;
  let lastCaseResult: LawCaseResult | undefined;
  if (tier.setup) {
    const setupStart = performance.now();
    try {
      await tier.setup();
    } catch (setupError) {
      setupDurationMs = performance.now() - setupStart;
      if (!tier.teardown) throw setupError;
      try {
        await tier.teardown();
      } catch (teardownError) {
        throw new AggregateError(
          [setupError, teardownError],
          `Tier "${tier.name}" setup and cleanup both failed.`,
        );
      }
      throw setupError;
    } finally {
      setupDurationMs = performance.now() - setupStart;
    }
  }
  const executionStart = performance.now();
  try {
    if (isArbitrary(law.given)) {
      let runIndex = 0;
      let shrinkStartedAt: number | undefined;
      const capturedFailureWorlds: unknown[] = [];
      const capturedFailures: CaseFailure[] = [];
      let retainedFailureIdentity:
        | FailureIdentity
        | undefined;
      let attemptedShrinks = 0;
      let rejectedDifferentFailure = 0;
      const shrinkAttempts: FindingShrinkAttempt[] = [];
      const property = fc.asyncProperty(
        law.given,
        async world => {
          executedCases += 1;
          const context = makeContext(
            law,
            tier,
            seed,
            runIndex,
            options.path,
          );
          lastContext = context;
          runIndex += 1;
          const candidateWorld =
            retainedFailureIdentity === undefined
              ? undefined
              : cloneWorld(world);
          try {
            const caseResult = await executeThroughTier(
              law,
              tier,
              world,
              context,
            );
            if (options.captureCaseResult) {
              lastCaseResult = caseResult;
            }
            completedRuns += 1;
            if (
              retainedFailureIdentity !== undefined &&
              candidateWorld !== undefined
            ) {
              attemptedShrinks += 1;
              shrinkAttempts.push({
                index: attemptedShrinks,
                outcome: 'no-violation',
                world: candidateWorld,
              });
            }
          } catch (error) {
            shrinkStartedAt ??= performance.now();
            const current = toError(error);
            const caseError = caseFailureFrom(current);
            const identity = failureIdentityFor(
              law,
              caseError?.original ?? current,
            );
            if (retainedFailureIdentity === undefined) {
              retainedFailureIdentity = identity;
            } else {
              attemptedShrinks += 1;
              if (
                !failureIdentityMatches(
                  retainedFailureIdentity,
                  identity,
                )
              ) {
                rejectedDifferentFailure += 1;
                shrinkAttempts.push({
                  index: attemptedShrinks,
                  outcome: 'different-failure',
                  world:
                    caseError?.result.world ??
                    candidateWorld ??
                    cloneWorld(world),
                  failureIdentity: identity,
                });
                return;
              }
              shrinkAttempts.push({
                index: attemptedShrinks,
                outcome: 'accepted',
                world:
                  caseError?.result.world ??
                  candidateWorld ??
                  cloneWorld(world),
                failureIdentity: identity,
              });
            }
            if (caseError) {
              capturedFailureWorlds.push(
                caseError.result.world,
              );
              capturedFailures.push(caseError);
            }
            throw error;
          }
        },
      );
      const details = await fc.check(property, {
        numRuns: runs,
        seed,
        ...(options.path ? { path: options.path } : {}),
        verbose: true,
      });
      if (details.failed) {
        const world = details.counterexample?.[0];
        const error = toError(
          details.errorInstance ??
            new Error(
              `Property failed after ${details.numRuns} generated run(s).`,
            ),
        );
        const caseError = caseFailureFrom(error);
        const failureWorld =
          caseError?.result.world ?? world;
        failure = {
          error: caseError?.original ?? error,
          world: failureWorld,
          result: caseError?.result ?? {
            world: failureWorld,
            observations: {},
          },
          context:
            caseError?.context ??
            makeContext(
              law,
              tier,
              details.seed,
              Math.max(0, runIndex - 1),
              details.counterexamplePath ??
                options.path ??
                '0',
            ),
          seed: details.seed,
          path: details.counterexamplePath ?? options.path ?? '0',
          shrink: fastCheckShrinkProvenance(
            details,
            shrinkStartedAt === undefined
              ? 0
              : performance.now() - shrinkStartedAt,
            capturedFailureWorlds,
          ),
          attemptedShrinks,
          rejectedDifferentFailure,
          shrinkAttempts,
          ...(capturedFailures[0]
            ? {
                originalResult:
                  capturedFailures[0].result,
              }
            : {}),
        };
      }
    } else {
      for (let index = 0; index < runs; index += 1) {
        executedCases += 1;
        const context = makeContext(
          law,
          tier,
          seed,
          index,
          options.path,
        );
        lastContext = context;
        const world = await resolveGiven(law.given, context);
        try {
          const caseResult = await executeThroughTier(
            law,
            tier,
            world,
            context,
          );
          if (options.captureCaseResult) {
            lastCaseResult = caseResult;
          }
          completedRuns += 1;
        } catch (error) {
          const current = toError(error);
          const caseError = caseFailureFrom(current);
          const failureWorld =
            caseError?.result.world ?? world;
          failure = {
            error: caseError?.original ?? current,
            world: failureWorld,
            result: caseError?.result ?? {
              world: failureWorld,
              observations: {},
            },
            context: caseError?.context ?? context,
            seed,
            path: options.path ?? String(index),
            shrink: singleCaseShrinkProvenance({
              world: failureWorld,
              seed,
              path: options.path ?? String(index),
            }),
            attemptedShrinks: 0,
            rejectedDifferentFailure: 0,
            shrinkAttempts: [],
            ...(caseError
              ? { originalResult: caseError.result }
              : {}),
          };
          break;
        }
      }
    }
  } finally {
    executionDurationMs =
      performance.now() - executionStart;
    if (tier.teardown) {
      const teardownStart = performance.now();
      try {
        await tier.teardown();
      } catch (teardownError) {
        if (failure) {
          throw new AggregateError(
            [failure.error, teardownError],
            `Law "${law.id}" failed and tier "${tier.name}" cleanup also failed.`,
          );
        }
        throw teardownError;
      } finally {
        teardownDurationMs =
          performance.now() - teardownStart;
      }
    }
  }

  const tierMetadata =
    (await tier.metadata?.(
      failure?.context ?? lastContext,
    )) ?? {};
  const runEnvironment = defaultEnvironment({
    packageVersion: config.packageVersion,
    ...(config.schemaHash
      ? { schemaHash: config.schemaHash }
      : {}),
    ...(config.migrationHash
      ? { migrationHash: config.migrationHash }
      : {}),
    ...tierMetadata,
    ...options.environment,
  });

  if (!failure) {
    try {
      await deterministicCache.knownSuccesses.set(successKey, {
        passed: true,
      });
    } catch {
      // Successful execution is authoritative; cache persistence is not.
    }
    const durationMs = performance.now() - start;
    const result: LawRunResult = {
      law,
      tier: tier.name,
      status: 'passed',
      runs: completedRuns,
      durationMs,
      seed,
      environment: runEnvironment,
      ...(lastCaseResult
        ? { caseResult: lastCaseResult }
        : {}),
      metrics: createLawRunMetrics({
        requestedRuns: runs,
        executedCases,
        successfulCases: completedRuns,
        totalDurationMs: durationMs,
        setupDurationMs,
        executionDurationMs,
        teardownDurationMs,
        shrinkDurationMs: 0,
        cacheEnabled,
        cacheLookups: cacheEnabled ? 1 : 0,
        cacheHits: 0,
      }),
    };
    await options.listener?.({ type: 'law:pass', law, result });
    return result;
  }

  const receiptInput = receiptFromFailure(
    law,
    tier,
    failure,
    runEnvironment,
    {
      requestedRuns: runs,
      executedCases,
      successfulCases: completedRuns,
    },
    findingEvidence,
  );
  let finding: Finding;
  if (options.receipts === false) {
    const receipt = redactReceiptValue<Receipt>(
      {
        ...receiptInput,
        receiptVersion: CURRENT_RECEIPT_VERSION,
        id: `RULEREPLAY-${contentHash(
          [law.id, tier.name, seed, failure.path],
          8,
        ).toUpperCase()}`,
        replay: `npx rulereplay replay --seed ${seed} --path ${failure.path} ${law.id}`,
        createdAt: new Date().toISOString(),
      },
      config.redact,
    );
    finding = { receipt };
  } else {
    const store =
      options.receipts ??
      new ReceiptStore({
        directory: config.receiptsDirectory,
        redact: config.redact,
      });
    const written = await store.write(receiptInput);
    finding = {
      receipt: written.receipt,
      directory: written.directory,
    };
  }
  const durationMs = performance.now() - start;
  const result: LawRunResult = {
    law,
    tier: tier.name,
    status: 'failed',
    runs: completedRuns,
    durationMs,
    seed,
    environment: runEnvironment,
    metrics: createLawRunMetrics({
      requestedRuns: runs,
      executedCases,
      successfulCases: completedRuns,
      totalDurationMs: durationMs,
      setupDurationMs,
      executionDurationMs,
      teardownDurationMs,
      shrinkDurationMs:
        failure.shrink.durationMs ?? 0,
      cacheEnabled,
      cacheLookups: cacheEnabled ? 1 : 0,
      cacheHits: 0,
    }),
    finding,
  };
  await options.listener?.({ type: 'law:fail', law, result });
  if (options.throwOnFailure) {
    throw new RuleReplayLawFailure(finding.receipt);
  }
  return result;
};

export interface RunLawsOptions extends RunLawOptions {
  tier?: Tier;
  tag?: string;
  id?: string;
  concurrency?: number;
}

export const runLaws = async (
  laws: readonly AnyLaw[],
  options: RunLawsOptions = {},
): Promise<LawRunResult[]> => {
  const selected = laws.filter(
    law =>
      (!options.tag || law.tags?.includes(options.tag)) &&
      (!options.id || law.id === options.id),
  );
  const concurrency = options.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RuleReplayConfigurationError(
      `RuleReplay run concurrency must be a positive integer; received ${String(
        concurrency,
      )}.`,
    );
  }
  const results: LawRunResult[] = new Array(selected.length);
  const findingEvidence = findingEvidenceForRun(
    options.findingEvidence,
  );
  await options.listener?.({
    type: 'run:start',
    data: {
      laws: selected.length,
      tier: options.tier?.name ?? 'pure',
    },
  });
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, selected.length) },
    async () => {
      while (cursor < selected.length) {
        const index = cursor;
        cursor += 1;
        const law = selected[index];
        if (law) {
          results[index] = await runLaw(law, {
            ...options,
            findingEvidence,
          });
        }
      }
    },
  );
  await Promise.all(workers);
  await options.listener?.({
    type: 'run:end',
    data: {
      laws: selected.length,
      passed: results.filter(result =>
        ['passed', 'cached'].includes(result.status),
      ).length,
      failed: results.filter(result => result.status === 'failed')
        .length,
    },
  });
  return results;
};

export interface RunLawTiersOptions
  extends Omit<RunLawOptions, 'tier' | 'path'> {
  tiers: readonly Tier[];
}

export interface RunPromotionPlanOptions
  extends Omit<RunLawOptions, 'tier'> {
  plan: PromotionPlan;
  tag?: string;
  id?: string;
}

interface PromotionState {
  counterexample?: Receipt;
  postgresFailed: boolean;
}

const PROMOTION_POLICIES = new Set([
  'always',
  'minimal-counterexamples',
  'confirmed-postgres-failures',
  'never',
]);

const planTierConcurrency = (
  entry: PromotionPlanTier,
  config: RuleReplayConfig,
): number => {
  if (entry.concurrency !== undefined) {
    return entry.concurrency;
  }
  switch (entry.tier.name) {
    case 'pure':
      return config.performance.pureWorkers === 'auto'
        ? availableParallelism()
        : config.performance.pureWorkers;
    case 'postgres':
      return config.performance.postgresWorkers;
    case 'browser':
      return config.performance.browserWorkers;
    default:
      return 1;
  }
};

const runBounded = async (
  indices: readonly number[],
  concurrency: number,
  run: (index: number) => Promise<void>,
): Promise<void> => {
  let cursor = 0;
  const workers = Array.from(
    {
      length: Math.min(concurrency, indices.length),
    },
    async () => {
      for (;;) {
        const position = cursor;
        cursor += 1;
        const index = indices[position];
        if (index === undefined) return;
        await run(index);
      }
    },
  );
  await Promise.all(workers);
};

/**
 * Executes a reusable, multi-law tier plan stage by stage. Each tier has an
 * independent bounded worker pool while result order remains law-major and
 * deterministic.
 */
export const runPromotionPlan = async (
  laws: readonly AnyLaw[],
  options: RunPromotionPlanOptions,
): Promise<LawRunResult[]> => {
  if (
    options.plan.__ruleReplayPromotionPlan !== true ||
    options.plan.version !== 1
  ) {
    throw new RuleReplayConfigurationError(
      'runPromotionPlan requires a plan created by promotionPlan().',
    );
  }
  const {
    plan,
    tag,
    id,
    path,
    ...sharedLawOptions
  } = options;
  const findingEvidence = findingEvidenceForRun(
    options.findingEvidence,
  );
  const selected = laws.filter(
    law =>
      (!tag || law.tags?.includes(tag)) &&
      (!id || law.id === id),
  );
  const config = normalizedConfig(options.config);
  const matrix: Array<Array<LawRunResult | undefined>> =
    selected.map(() =>
      new Array<LawRunResult | undefined>(
        plan.tiers.length,
      ),
    );
  const states: PromotionState[] = selected.map(() => ({
    postgresFailed: false,
  }));

  await options.listener?.({
    type: 'run:start',
    data: {
      plan: plan.name,
      laws: selected.length,
      tiers: plan.tiers.map(entry => entry.tier.name),
    },
  });

  for (
    let tierIndex = 0;
    tierIndex < plan.tiers.length;
    tierIndex += 1
  ) {
    const entry = plan.tiers[tierIndex]!;
    const runnable: number[] = [];
    for (
      let lawIndex = 0;
      lawIndex < selected.length;
      lawIndex += 1
    ) {
      const law = selected[lawIndex]!;
      const state = states[lawIndex]!;
      const policy =
        law.tiers?.[entry.tier.name]?.promote ?? 'always';
      if (!PROMOTION_POLICIES.has(policy)) {
        throw new RuleReplayConfigurationError(
          `Law "${law.id}" has unsupported promotion policy "${String(policy)}" for tier "${entry.tier.name}".`,
        );
      }
      const shouldRun =
        tierIndex === 0 ||
        policy === 'always' ||
        (policy === 'minimal-counterexamples' &&
          state.counterexample !== undefined) ||
        (policy === 'confirmed-postgres-failures' &&
          state.postgresFailed);
      if (policy === 'never' || !shouldRun) {
        const skipped: LawRunResult = {
          law,
          tier: entry.tier.name,
          status: 'skipped',
          runs: 0,
          durationMs: 0,
          seed: options.seed ?? 0,
          metrics: skippedLawRunMetrics(),
        };
        matrix[lawIndex]![tierIndex] = skipped;
        await options.listener?.({
          type: 'law:skip',
          law,
          result: skipped,
        });
      } else {
        runnable.push(lawIndex);
      }
    }

    await runBounded(
      runnable,
      planTierConcurrency(entry, config),
      async lawIndex => {
        const law = selected[lawIndex]!;
        const state = states[lawIndex]!;
        const policy =
          law.tiers?.[entry.tier.name]?.promote ??
          'always';
        const tierEvidence: FindingTierExecution[] =
          plan.tiers.map(
            (plannedEntry, plannedIndex) => {
              const recorded =
                matrix[lawIndex]?.[plannedIndex];
              const status =
                recorded?.status ?? 'not-run';
              return {
                tier: plannedEntry.tier.name,
                status,
                authoritative:
                  plannedEntry.tier.authoritative ===
                  true,
                detail:
                  status === 'not-run'
                    ? 'This tier had not executed when the finding was recorded.'
                    : `The ${String(
                        plannedEntry.tier.name,
                      )} tier ${status}.`,
              };
            },
          );
        const result =
          state.counterexample &&
          (policy === 'minimal-counterexamples' ||
            policy === 'confirmed-postgres-failures')
            ? await replayLaw(law, state.counterexample, {
              ...sharedLawOptions,
              tier: entry.tier,
              findingEvidence: {
                ...findingEvidence,
                plan: plan.name,
                tiers: tierEvidence,
              },
            })
            : await runLaw(law, {
                ...sharedLawOptions,
                tier: entry.tier,
                findingEvidence: {
                  ...findingEvidence,
                  plan: plan.name,
                  tiers: tierEvidence,
                },
                ...(path === undefined ? {} : { path }),
              });
        matrix[lawIndex]![tierIndex] = result;
        if (result.status === 'failed' && result.finding) {
          state.counterexample = result.finding.receipt;
        }
        if (entry.tier.name === 'postgres') {
          state.postgresFailed =
            result.status === 'failed';
        }
      },
    );
  }

  const results = matrix.flatMap(row =>
    row.flatMap(result => (result ? [result] : [])),
  );
  await options.listener?.({
    type: 'run:end',
    data: {
      plan: plan.name,
      laws: selected.length,
      tiers: plan.tiers.length,
      passed: results.filter(result =>
        ['passed', 'cached'].includes(result.status),
      ).length,
      failed: results.filter(
        result => result.status === 'failed',
      ).length,
      skipped: results.filter(
        result => result.status === 'skipped',
      ).length,
    },
  });
  return results;
};

export const runLawTiers = async (
  law: AnyLaw,
  options: RunLawTiersOptions,
): Promise<LawRunResult[]> => {
  const { tiers, ...lawOptions } = options;
  return runPromotionPlan([law], {
    ...lawOptions,
    plan: promotionPlan({
      name: `${law.id} tiers`,
      tiers,
    }),
  });
};

export const replayLaw = async (
  law: AnyLaw,
  receipt: Receipt,
  options: Omit<RunLawOptions, 'seed' | 'path'> = {},
): Promise<LawRunResult> => {
  if (
    receipt.lawId !== law.id ||
    receipt.lawKind !== law.kind
  ) {
    throw new RuleReplayConfigurationError(
      `Receipt "${receipt.id}" belongs to ${receipt.lawKind} law "${receipt.lawId}", not ${law.kind} law "${law.id}".`,
    );
  }
  const replayed = {
    ...law,
    given: cloneWorld(receipt.world),
    ...(law.kind === 'race'
      ? {
          schedule:
            raceScheduleFromHistory(receipt.history) ??
            law.schedule,
        }
      : {}),
  } as AnyLaw;
  return runLaw(replayed, {
    ...options,
    runs: 1,
    seed: receipt.seed,
    path: receipt.path,
    cache: false,
    captureCaseResult: true,
  });
};
