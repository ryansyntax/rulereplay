import { RuleReplayAssertionError } from './errors.js';
import { formatSemanticDiff } from './diff.js';
import { getAtPath, splitPath } from './path.js';
import { stableStringify } from './hash.js';
import type {
  AtomicAttempt,
  AtomicContext,
  MetamorphContext,
  ParityContext,
  RaceContext,
  RaceOutcome,
  Relation,
} from './types.js';

export const relation = <TContext>(
  name: string,
  check: (context: TContext) => void | Promise<void>,
  fingerprint?: unknown,
): Relation<TContext> => {
  if (!name.trim()) {
    throw new TypeError(
      'A RuleReplay relation requires a visible name.',
    );
  }
  if (typeof check !== 'function') {
    throw new TypeError(
      `RuleReplay relation "${name}" requires a check function.`,
    );
  }
  return Object.freeze({
    __ruleReplayRelation: true as const,
    name,
    ...(fingerprint === undefined ? {} : { fingerprint }),
    check,
  });
};

export const deepEqual = (left: unknown, right: unknown): boolean =>
  stableStringify(left) === stableStringify(right);

export interface AgreeOptions {
  compare?: (
    left: unknown,
    right: unknown,
    names: readonly [string, string],
  ) => boolean;
}

export const agree = <TWorld = unknown, TObservation = unknown>(
  options: AgreeOptions = {},
): Relation<ParityContext<TWorld, TObservation>> =>
  relation('agree', context => {
    const entries = Object.entries(context.observations);
    const [firstName, first] = entries[0] ?? [];
    if (!firstName) {
      throw new RuleReplayAssertionError(
        'Parity produced no authority observations.',
      );
    }
    for (const [name, observation] of entries.slice(1)) {
      const matches = options.compare
        ? options.compare(first, observation, [firstName, name])
        : deepEqual(first, observation);
      if (!matches) {
        throw new RuleReplayAssertionError(
          formatSemanticDiff(firstName, first, name, observation),
          {
            authorities: [firstName, name],
            observations: {
              [firstName]: first,
              [name]: observation,
            },
          },
        );
      }
    }
  }, {
    compare: options.compare
      ? String(options.compare)
      : undefined,
  });

export const unchanged = <
  TWorld = unknown,
  TResult = unknown,
  TObservation = unknown,
>(
  options: {
    compare?: (before: TObservation, after: TObservation) => boolean;
  } = {},
): Relation<MetamorphContext<TWorld, TResult, TObservation>> =>
  relation('unchanged', context => {
    const matches = options.compare
      ? options.compare(context.before, context.after)
      : deepEqual(context.before, context.after);
    if (!matches) {
      const names =
        context.transformations.length > 0
          ? ` after ${context.transformations.join(' → ')}`
          : '';
      throw new RuleReplayAssertionError(
        `Observed business meaning changed${names}.\n${formatSemanticDiff(
          'before',
          context.before,
          'after',
          context.after,
        )}`,
        {
          before: context.before,
          after: context.after,
          transformations: context.transformations,
        },
      );
    }
  }, {
    compare: options.compare
      ? String(options.compare)
      : undefined,
  });

const effectValue = (observation: unknown, effect: string): unknown =>
  getAtPath(observation, splitPath(effect));

export interface AllOrNothingOptions {
  effects: readonly string[];
  allowCommittedOnFailure?: boolean;
  isFailure?: (
    attempt: AtomicAttempt<unknown>,
  ) => boolean;
}

export const allOrNothing = <
  TWorld = unknown,
  TObservation = unknown,
>(
  options: AllOrNothingOptions,
): Relation<AtomicContext<TWorld, TObservation>> =>
  relation('allOrNothing', context => {
    if (options.effects.length === 0) {
      throw new RuleReplayAssertionError(
        'allOrNothing requires at least one observed effect.',
      );
    }

    const successChanges = options.effects.map(effect => ({
      effect,
      changed: !deepEqual(
        effectValue(context.initial, effect),
        effectValue(context.success, effect),
      ),
    }));
    const unchangedOnSuccess = successChanges
      .filter(item => !item.changed)
      .map(item => item.effect);
    if (unchangedOnSuccess.length > 0) {
      throw new RuleReplayAssertionError(
        `Successful transition did not produce observed effects: ${unchangedOnSuccess.join(', ')}.`,
        { initial: context.initial, success: context.success },
      );
    }

    for (const attempt of context.attempts) {
      if (!attempt.hit) {
        throw new RuleReplayAssertionError(
          `Configured failpoint "${attempt.failpoint}" was never hit. Atomic proof fails closed.`,
        );
      }
      const failed = options.isFailure
        ? options.isFailure(attempt)
        : attempt.error !== undefined;
      if (!failed) {
        throw new RuleReplayAssertionError(
          `Injected failpoint "${attempt.failpoint}" was swallowed or reported success. Atomic proof fails closed.`,
          {
            failpoint: attempt.failpoint,
            returned: attempt.returned,
            result: attempt.result,
          },
        );
      }
      const states = options.effects.map(effect => {
        const value = effectValue(attempt.observation, effect);
        if (deepEqual(value, effectValue(context.initial, effect))) {
          return 'rolled-back';
        }
        if (deepEqual(value, effectValue(context.success, effect))) {
          return 'committed';
        }
        return 'partial';
      });
      const unique = new Set(states);
      if (
        unique.has('partial') ||
        (unique.has('rolled-back') && unique.has('committed'))
      ) {
        const detail = options.effects
          .map((effect, index) => `${effect}=${states[index]}`)
          .join(', ');
        throw new RuleReplayAssertionError(
          `Partial commit at "${attempt.failpoint}": ${detail}.`,
          {
            failpoint: attempt.failpoint,
            initial: context.initial,
            success: context.success,
            failed: attempt.observation,
          },
        );
      }
      if (
        unique.size === 1 &&
        unique.has('committed') &&
        options.allowCommittedOnFailure !== true
      ) {
        throw new RuleReplayAssertionError(
          `Operation reported failure after every observed effect committed at "${attempt.failpoint}". Set allowCommittedOnFailure only for an explicitly modelled post-commit failpoint.`,
          {
            failpoint: attempt.failpoint,
            failed: attempt.observation,
          },
        );
      }
    }
  }, {
    effects: [...options.effects],
    allowCommittedOnFailure:
      options.allowCommittedOnFailure ?? false,
    isFailure: options.isFailure
      ? String(options.isFailure)
      : undefined,
  });

const responseStatus = (outcome: RaceOutcome): number | undefined => {
  const value = outcome.value;
  if (
    value &&
    typeof value === 'object' &&
    'status' in value &&
    typeof (value as { status?: unknown }).status === 'number'
  ) {
    return (value as { status: number }).status;
  }
  return undefined;
};

export const defaultWinner = (outcome: RaceOutcome): boolean => {
  if (outcome.status === 'rejected') return false;
  const status = responseStatus(outcome);
  if (status !== undefined) return status >= 200 && status < 300;
  const value = outcome.value;
  if (
    value &&
    typeof value === 'object' &&
    'winner' in value &&
    typeof (value as { winner?: unknown }).winner === 'boolean'
  ) {
    return (value as { winner: boolean }).winner;
  }
  return true;
};

export interface OneWinnerOptions {
  winners?: number;
  loserStatus?: number;
  [observationField: string]: unknown;
}

export const oneWinner = <
  TWorld = unknown,
  TObservation = unknown,
>(
  options: OneWinnerOptions = {},
): Relation<RaceContext<TWorld, TObservation>> =>
  relation('oneWinner', context => {
    const expectedWinners =
      typeof options.winners === 'number' ? options.winners : 1;
    if (context.winners.length !== expectedWinners) {
      throw new RuleReplayAssertionError(
        `Expected ${expectedWinners} race winner${
          expectedWinners === 1 ? '' : 's'
        }, observed ${context.winners.length}.`,
        { outcomes: context.outcomes },
      );
    }
    if (options.loserStatus !== undefined) {
      const unexpected = context.losers.filter(
        outcome => responseStatus(outcome) !== options.loserStatus,
      );
      if (unexpected.length > 0) {
        throw new RuleReplayAssertionError(
          `Expected every race loser to report status ${options.loserStatus}.`,
          { losers: context.losers },
        );
      }
    }
    const reserved = new Set(['winners', 'loserStatus']);
    for (const [field, expected] of Object.entries(options)) {
      if (reserved.has(field)) continue;
      const actual = effectValue(context.observation, field);
      if (!deepEqual(actual, expected)) {
        throw new RuleReplayAssertionError(
          `Race converged with unexpected ${field}: expected ${stableStringify(
            expected,
          )}, observed ${stableStringify(actual)}.`,
          { field, expected, actual },
        );
      }
    }
  }, options);

export const never = <TContext>(
  predicate: (context: TContext) => boolean | Promise<boolean>,
  message = 'A forbidden condition was observed.',
): Relation<TContext> =>
  relation('never', async context => {
    if (await predicate(context)) {
      throw new RuleReplayAssertionError(message, { context });
    }
  }, {
    predicate: String(predicate),
    message,
  });

export const subsetOf = <T>(
  subset: Iterable<T>,
  superset: Iterable<T>,
  options: { key?: (item: T) => unknown } = {},
): boolean => {
  const key = options.key ?? ((item: T) => item);
  const allowed = new Set([...superset].map(key));
  return [...subset].every(item => allowed.has(key(item)));
};
