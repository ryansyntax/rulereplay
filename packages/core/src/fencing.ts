import { RuleReplayAssertionError } from './errors.js';
import { relation } from './relations.js';
import type { Relation } from './types.js';

/**
 * JSON-safe fencing tokens. PostgreSQL bigint values should be observed as
 * canonical decimal strings.
 */
export type FencingToken = number | string;

export interface FencingClaim {
  readonly type: 'claim';
  readonly claimantId: string;
  readonly token: FencingToken;
  readonly accepted: boolean;
}

export interface FencedMutation {
  readonly type: 'mutation';
  readonly claimantId: string;
  readonly token: FencingToken;
  readonly operation: string;
  readonly applied: boolean;
}

export type FencingEvent = FencingClaim | FencedMutation;

export interface FencingOwner {
  readonly claimantId: string;
  readonly token: FencingToken;
}

export interface FencingObservation {
  /**
   * Claims and mutations in their durable linearisation order.
   */
  readonly events: readonly FencingEvent[];
  /**
   * The owner persisted after all observed events.
   */
  readonly current: FencingOwner | null;
}

export interface FencingTokenOptions {
  /**
   * Override ordering for a JSON-safe application token format.
   */
  readonly compare?: (
    left: FencingToken,
    right: FencingToken,
  ) => number;
}

const DECIMAL_TOKEN = /^(?:0|[1-9]\d*)$/;

const defaultCompare = (
  left: FencingToken,
  right: FencingToken,
): number => {
  const normalize = (token: FencingToken): bigint => {
    if (typeof token === 'number') {
      if (!Number.isSafeInteger(token) || token < 0) {
        throw new TypeError(
          `Numeric fencing token ${String(token)} must be a non-negative safe integer.`,
        );
      }
      return BigInt(token);
    }
    if (!DECIMAL_TOKEN.test(token)) {
      throw new TypeError(
        `String fencing token "${token}" must be canonical unsigned decimal.`,
      );
    }
    return BigInt(token);
  };
  const normalizedLeft = normalize(left);
  const normalizedRight = normalize(right);
  return normalizedLeft < normalizedRight
    ? -1
    : normalizedLeft > normalizedRight
      ? 1
      : 0;
};

const visible = (value: string, field: string): void => {
  if (value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string.`);
  }
};

export const fencingClaim = (
  claim: Omit<FencingClaim, 'type'>,
): FencingClaim => {
  visible(claim.claimantId, 'Fencing claimant identity');
  return Object.freeze({
    type: 'claim' as const,
    ...claim,
  });
};

export const fencedMutation = (
  mutation: Omit<FencedMutation, 'type'>,
): FencedMutation => {
  visible(
    mutation.claimantId,
    'Fenced mutation claimant identity',
  );
  visible(mutation.operation, 'Fenced mutation operation');
  return Object.freeze({
    type: 'mutation' as const,
    ...mutation,
  });
};

const fail = (
  message: string,
  observation: FencingObservation,
): never => {
  throw new RuleReplayAssertionError(message, {
    fencing: observation,
  });
};

const compareTokens = (
  left: FencingToken,
  right: FencingToken,
  observation: FencingObservation,
  compare: NonNullable<FencingTokenOptions['compare']>,
): number => {
  let result: number;
  try {
    result = compare(left, right);
  } catch (error) {
    return fail(
      `Fencing tokens could not be ordered: ${
        error instanceof Error ? error.message : String(error)
      }`,
      observation,
    );
  }
  if (!Number.isFinite(result)) {
    return fail(
      'Fencing token comparator returned a non-finite result.',
      observation,
    );
  }
  return Math.sign(result);
};

const sameOwner = (
  left: FencingOwner,
  right: FencingOwner,
  observation: FencingObservation,
  compare: NonNullable<FencingTokenOptions['compare']>,
): boolean =>
  left.claimantId === right.claimantId &&
  compareTokens(
    left.token,
    right.token,
    observation,
    compare,
  ) === 0;

/**
 * Proves that only the latest accepted claimant can apply a mutation and that
 * the persisted owner agrees with the accepted claim history.
 */
export const assertFencingTokens = (
  observation: FencingObservation,
  options: FencingTokenOptions = {},
): void => {
  const compare = options.compare ?? defaultCompare;
  let active: FencingOwner | null = null;

  for (const [index, event] of observation.events.entries()) {
    compareTokens(
      event.token,
      event.token,
      observation,
      compare,
    );
    if (event.claimantId.trim().length === 0) {
      fail(
        `Fencing event ${index} has no claimant identity.`,
        observation,
      );
    }
    if (event.type === 'claim') {
      if (
        event.accepted &&
        active !== null &&
        compareTokens(
          event.token,
          active.token,
          observation,
          compare,
        ) <= 0
      ) {
        fail(
          `Claimant "${event.claimantId}" acquired non-increasing fencing token ${String(event.token)} after ${String(active.token)}.`,
          observation,
        );
      }
      if (event.accepted) {
        active = {
          claimantId: event.claimantId,
          token: event.token,
        };
      }
      continue;
    }

    if (event.operation.trim().length === 0) {
      fail(
        `Fenced mutation ${index} has no operation name.`,
        observation,
      );
    }
    if (!event.applied) continue;
    if (active === null) {
      return fail(
        `Mutation "${event.operation}" was applied before any fencing claim won.`,
        observation,
      );
    }
    if (
      event.claimantId !== active.claimantId ||
      compareTokens(
        event.token,
        active.token,
        observation,
        compare,
      ) !== 0
    ) {
      fail(
        `Stale claimant "${event.claimantId}" applied "${event.operation}" with token ${String(event.token)} after claimant "${active.claimantId}" won token ${String(active.token)}.`,
        observation,
      );
    }
  }

  if (active === null) {
    if (observation.current !== null) {
      fail(
        'Persisted fencing owner exists without an accepted claim.',
        observation,
      );
    }
    return;
  }
  if (
    observation.current === null ||
    !sameOwner(
      active,
      observation.current,
      observation,
      compare,
    )
  ) {
    fail(
      `Persisted fencing owner does not match claimant "${active.claimantId}" at token ${String(active.token)}.`,
      observation,
    );
  }
};

type ObservationContext = {
  readonly observation: FencingObservation;
};

export function fencingTokens(
  options?: FencingTokenOptions,
): Relation<ObservationContext>;
export function fencingTokens<TContext>(
  select: (context: TContext) => FencingObservation,
  options?: FencingTokenOptions,
): Relation<TContext>;
export function fencingTokens<TContext>(
  selectOrOptions:
    | ((context: TContext) => FencingObservation)
    | FencingTokenOptions = {},
  relationOptions: FencingTokenOptions = {},
): Relation<TContext | ObservationContext> {
  const select =
    typeof selectOrOptions === 'function'
      ? selectOrOptions
      : (context: ObservationContext) =>
          context.observation;
  const options =
    typeof selectOrOptions === 'function'
      ? relationOptions
      : selectOrOptions;
  return relation(
    'fencingTokens',
    context => {
      assertFencingTokens(
        select(context as TContext & ObservationContext),
        options,
      );
    },
    {
      select: String(select),
      compare: options.compare
        ? String(options.compare)
        : 'unsigned-decimal',
    },
  );
}
