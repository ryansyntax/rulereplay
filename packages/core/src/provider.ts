import { RuleReplayAssertionError } from './errors.js';
import { contentHash } from './hash.js';
import { relation } from './relations.js';
import type { Relation } from './types.js';

export interface ProviderAcceptedOutcome {
  readonly status: 'accepted';
  readonly providerReference?: string;
}

export interface ProviderRejectedOutcome {
  readonly status: 'rejected';
  readonly reason: string;
  readonly retryable: boolean;
}

export interface ProviderUnknownOutcome {
  readonly status: 'unknown';
  readonly reason: string;
}

export type ProviderOutcome =
  | ProviderAcceptedOutcome
  | ProviderRejectedOutcome
  | ProviderUnknownOutcome;

export interface ProviderAttempt {
  readonly attemptId: string;
  readonly deliveryId: string;
  readonly outcome: ProviderOutcome;
}

export interface PersistedProviderOutcome {
  readonly deliveryId: string;
  readonly status: ProviderOutcome['status'];
  readonly providerReference?: string;
  readonly reason?: string;
}

export interface ProviderRetry {
  readonly scheduled: boolean;
  readonly deliveryId?: string;
}

/**
 * The durable truth needed to prove that a provider call cannot become an
 * untracked or multiply identified occurrence.
 */
export interface ProviderBoundaryObservation {
  readonly deliveryId: string;
  readonly attempts: readonly ProviderAttempt[];
  readonly persisted: PersistedProviderOutcome | null;
  readonly retry: ProviderRetry;
}

export interface ProviderBoundaryOptions {
  /**
   * Require an explicit retry for an unknown or retryable rejected outcome.
   * Enabled by default so the proof also covers recovery, not only safety.
   */
  readonly requireRetryForRetryable?: boolean;
}

const IDENTITY_NAMESPACE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

const nonEmpty = (value: string, field: string): void => {
  if (value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string.`);
  }
};

/**
 * Derives a stable, non-reversible identity from product occurrence data.
 * Retry attempts must reuse this identity as their provider idempotency key.
 */
export const deliveryIdentity = (
  namespace: string,
  stableOccurrence: unknown,
): string => {
  if (!IDENTITY_NAMESPACE.test(namespace)) {
    throw new TypeError(
      'Delivery identity namespace must use lowercase product language.',
    );
  }
  if (stableOccurrence === undefined) {
    throw new TypeError(
      'Delivery identity requires stable occurrence data.',
    );
  }
  return `${namespace}_${contentHash(
    {
      namespace,
      occurrence: stableOccurrence,
    },
    32,
  )}`;
};

export const providerAccepted = (
  options: {
    providerReference?: string;
  } = {},
): ProviderAcceptedOutcome => {
  if (options.providerReference !== undefined) {
    nonEmpty(
      options.providerReference,
      'Provider reference',
    );
  }
  return Object.freeze({
    status: 'accepted' as const,
    ...(options.providerReference === undefined
      ? {}
      : { providerReference: options.providerReference }),
  });
};

export const providerRejected = (options: {
  reason: string;
  retryable: boolean;
}): ProviderRejectedOutcome => {
  nonEmpty(options.reason, 'Provider rejection reason');
  return Object.freeze({
    status: 'rejected' as const,
    reason: options.reason,
    retryable: options.retryable,
  });
};

export const providerUnknown = (options: {
  reason: string;
}): ProviderUnknownOutcome => {
  nonEmpty(options.reason, 'Unknown provider outcome reason');
  return Object.freeze({
    status: 'unknown' as const,
    reason: options.reason,
  });
};

const fail = (
  message: string,
  observation: ProviderBoundaryObservation,
): never => {
  throw new RuleReplayAssertionError(message, {
    providerBoundary: observation,
  });
};

const observedIdentity = (
  value: string,
  field: string,
  observation: ProviderBoundaryObservation,
): void => {
  if (value.trim().length === 0) {
    fail(`${field} must be a non-empty string.`, observation);
  }
};

const validateOutcome = (
  outcome: ProviderOutcome,
  observation: ProviderBoundaryObservation,
): void => {
  switch (outcome.status) {
    case 'accepted':
      if (
        outcome.providerReference !== undefined &&
        outcome.providerReference.trim().length === 0
      ) {
        fail(
          'Provider accepted with an empty provider reference.',
          observation,
        );
      }
      return;
    case 'rejected':
      if (outcome.reason.trim().length === 0) {
        fail(
          'Provider rejected without a durable reason.',
          observation,
        );
      }
      return;
    case 'unknown':
      if (outcome.reason.trim().length === 0) {
        fail(
          'Provider outcome is unknown without a durable reason.',
          observation,
        );
      }
      return;
    default:
      return fail(
        `Unsupported provider outcome: ${String(
          (outcome as { status?: unknown }).status,
        )}.`,
        observation,
      );
  }
};

/**
 * Proves persistence, retry, and delivery-identity semantics at an external
 * provider boundary.
 */
export const assertProviderBoundary = (
  observation: ProviderBoundaryObservation,
  options: ProviderBoundaryOptions = {},
): void => {
  observedIdentity(
    observation.deliveryId,
    'Delivery identity',
    observation,
  );
  if (observation.attempts.length === 0) {
    fail(
      'Provider boundary recorded no delivery attempt.',
      observation,
    );
  }

  const attemptIds = new Set<string>();
  for (const attempt of observation.attempts) {
    observedIdentity(
      attempt.attemptId,
      'Provider attempt identity',
      observation,
    );
    if (attemptIds.has(attempt.attemptId)) {
      fail(
        `Provider attempt identity "${attempt.attemptId}" was reused.`,
        observation,
      );
    }
    attemptIds.add(attempt.attemptId);
    if (attempt.deliveryId !== observation.deliveryId) {
      fail(
        `Provider attempt "${attempt.attemptId}" lost delivery identity "${observation.deliveryId}".`,
        observation,
      );
    }
    validateOutcome(attempt.outcome, observation);
  }

  for (const attempt of observation.attempts.slice(0, -1)) {
    const terminal =
      attempt.outcome.status === 'accepted' ||
      (attempt.outcome.status === 'rejected' &&
        !attempt.outcome.retryable);
    if (terminal) {
      fail(
        `Provider was called again after terminal ${attempt.outcome.status} attempt "${attempt.attemptId}".`,
        observation,
      );
    }
  }

  const latest = observation.attempts.at(-1)!;
  const persisted = observation.persisted;
  if (persisted === null) {
    return fail(
      `Provider ${latest.outcome.status} outcome has no durable local record.`,
      observation,
    );
  }
  if (persisted.deliveryId !== observation.deliveryId) {
    fail(
      'Persisted provider outcome lost the delivery identity.',
      observation,
    );
  }
  if (persisted.status !== latest.outcome.status) {
    fail(
      `Persisted provider status "${persisted.status}" contradicts latest provider status "${latest.outcome.status}".`,
      observation,
    );
  }
  if (
    latest.outcome.status === 'accepted' &&
    latest.outcome.providerReference !== undefined &&
    persisted.providerReference !==
      latest.outcome.providerReference
  ) {
    fail(
      'Persisted acceptance lost the provider reference.',
      observation,
    );
  }
  if (
    latest.outcome.status !== 'accepted' &&
    persisted.reason !== latest.outcome.reason
  ) {
    fail(
      `Persisted ${latest.outcome.status} outcome lost its reason.`,
      observation,
    );
  }

  const shouldRetry =
    latest.outcome.status === 'unknown' ||
    (latest.outcome.status === 'rejected' &&
      latest.outcome.retryable);
  if (observation.retry.scheduled) {
    if (observation.retry.deliveryId !== observation.deliveryId) {
      fail(
        'Scheduled provider retry lost the delivery identity.',
        observation,
      );
    }
    if (!shouldRetry) {
      fail(
        `Provider retry was scheduled after terminal ${latest.outcome.status}.`,
        observation,
      );
    }
  } else if (
    shouldRetry &&
    options.requireRetryForRetryable !== false
  ) {
    fail(
      `Provider ${latest.outcome.status} outcome has no durable retry.`,
      observation,
    );
  }
};

type ObservationContext = {
  readonly observation: ProviderBoundaryObservation;
};

export function providerBoundary(
  options?: ProviderBoundaryOptions,
): Relation<ObservationContext>;
export function providerBoundary<TContext>(
  select: (
    context: TContext,
  ) => ProviderBoundaryObservation,
  options?: ProviderBoundaryOptions,
): Relation<TContext>;
export function providerBoundary<TContext>(
  selectOrOptions:
    | ((
        context: TContext,
      ) => ProviderBoundaryObservation)
    | ProviderBoundaryOptions = {},
  relationOptions: ProviderBoundaryOptions = {},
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
    'providerBoundary',
    context => {
      assertProviderBoundary(
        select(context as TContext & ObservationContext),
        options,
      );
    },
    {
      select: String(select),
      requireRetryForRetryable:
        options.requireRetryForRetryable ?? true,
    },
  );
}
