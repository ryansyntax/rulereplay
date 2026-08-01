import {
  assertProviderBoundary,
  clearRegistry,
  deliveryIdentity,
  invariant,
  providerAccepted,
  providerBoundary,
  providerRejected,
  providerUnknown,
  runLaw,
} from '@rulereplay/core';
import type {
  ProviderBoundaryObservation,
  ProviderOutcome,
} from '@rulereplay/core';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

const deliveryId = deliveryIdentity(
  'correction-reminder',
  {
    supplierId: 'supplier-1',
    correctionId: 'correction-7',
    cooldown: '2026-07-26',
  },
);

const observation = (
  outcome: ProviderOutcome,
  options: {
    persisted?: ProviderBoundaryObservation['persisted'];
    retry?: ProviderBoundaryObservation['retry'];
    attempts?: ProviderBoundaryObservation['attempts'];
  } = {},
): ProviderBoundaryObservation => ({
  deliveryId,
  attempts:
    options.attempts ??
    [
      {
        attemptId: 'attempt-1',
        deliveryId,
        outcome,
      },
    ],
  persisted:
    options.persisted === undefined
      ? {
          deliveryId,
          status: outcome.status,
          ...(outcome.status === 'accepted' &&
          outcome.providerReference !== undefined
            ? {
                providerReference:
                  outcome.providerReference,
              }
            : outcome.status === 'accepted'
              ? {}
              : { reason: outcome.reason }),
        }
      : options.persisted,
  retry:
    options.retry ??
    (outcome.status === 'unknown' ||
    (outcome.status === 'rejected' && outcome.retryable)
      ? {
          scheduled: true,
          deliveryId,
        }
      : { scheduled: false }),
});

describe('provider boundary contracts', () => {
  it('derives deterministic, occurrence-scoped delivery identities', () => {
    expect(
      deliveryIdentity('correction-reminder', {
        correctionId: 'correction-7',
        supplierId: 'supplier-1',
        cooldown: '2026-07-26',
      }),
    ).toBe(deliveryId);
    expect(
      deliveryIdentity('correction-reminder', {
        supplierId: 'supplier-1',
        correctionId: 'correction-8',
        cooldown: '2026-07-26',
      }),
    ).not.toBe(deliveryId);
    expect(() =>
      deliveryIdentity('Correction Reminder', {
        correctionId: 'correction-7',
      }),
    ).toThrow(/lowercase product language/);
    expect(() =>
      deliveryIdentity(
        'correction-reminder',
        undefined,
      ),
    ).toThrow(/stable occurrence data/);
  });

  it.each([
    {
      name: 'accepted',
      outcome: providerAccepted({
        providerReference: 'provider-42',
      }),
    },
    {
      name: 'retryable rejection',
      outcome: providerRejected({
        reason: 'provider unavailable',
        retryable: true,
      }),
    },
    {
      name: 'terminal rejection',
      outcome: providerRejected({
        reason: 'invalid destination',
        retryable: false,
      }),
    },
    {
      name: 'unknown',
      outcome: providerUnknown({
        reason: 'connection ended before acknowledgement',
      }),
    },
  ])(
    'accepts a persisted $name outcome with correct retry semantics',
    ({ outcome }) => {
      expect(() =>
        assertProviderBoundary(observation(outcome)),
      ).not.toThrow();
    },
  );

  it('allows an unknown attempt to converge on one accepted delivery identity', () => {
    const accepted = providerAccepted({
      providerReference: 'provider-43',
    });
    expect(() =>
      assertProviderBoundary(
        observation(accepted, {
          attempts: [
            {
              attemptId: 'attempt-1',
              deliveryId,
              outcome: providerUnknown({
                reason: 'timed out',
              }),
            },
            {
              attemptId: 'attempt-2',
              deliveryId,
              outcome: accepted,
            },
          ],
        }),
      ),
    ).not.toThrow();
  });

  it.each([
    {
      name: 'accepted without persistence',
      value: observation(providerAccepted(), {
        persisted: null,
      }),
      message: /no durable local record/,
    },
    {
      name: 'accepted with a retry',
      value: observation(providerAccepted(), {
        retry: { scheduled: true, deliveryId },
      }),
      message: /retry was scheduled after terminal accepted/,
    },
    {
      name: 'unknown without a retry',
      value: observation(
        providerUnknown({ reason: 'timed out' }),
        {
          retry: { scheduled: false },
        },
      ),
      message: /has no durable retry/,
    },
    {
      name: 'retry with a new delivery identity',
      value: observation(
        providerUnknown({ reason: 'timed out' }),
        {
          retry: {
            scheduled: true,
            deliveryId: 'different-delivery',
          },
        },
      ),
      message: /retry lost the delivery identity/,
    },
    {
      name: 'attempt with a new delivery identity',
      value: observation(providerAccepted(), {
        attempts: [
          {
            attemptId: 'attempt-1',
            deliveryId: 'different-delivery',
            outcome: providerAccepted(),
          },
        ],
      }),
      message: /attempt .* lost delivery identity/,
    },
    {
      name: 'reused attempt identity',
      value: observation(providerAccepted(), {
        attempts: [
          {
            attemptId: 'attempt-1',
            deliveryId,
            outcome: providerUnknown({
              reason: 'timed out',
            }),
          },
          {
            attemptId: 'attempt-1',
            deliveryId,
            outcome: providerAccepted(),
          },
        ],
      }),
      message: /attempt identity .* was reused/,
    },
    {
      name: 'call after known acceptance',
      value: observation(providerAccepted(), {
        attempts: [
          {
            attemptId: 'attempt-1',
            deliveryId,
            outcome: providerAccepted(),
          },
          {
            attemptId: 'attempt-2',
            deliveryId,
            outcome: providerAccepted(),
          },
        ],
      }),
      message: /called again after terminal accepted/,
    },
    {
      name: 'contradictory persisted state',
      value: observation(providerAccepted(), {
        persisted: {
          deliveryId,
          status: 'unknown',
        },
      }),
      message: /contradicts latest provider status/,
    },
    {
      name: 'lost provider reference',
      value: observation(
        providerAccepted({
          providerReference: 'provider-42',
        }),
        {
          persisted: {
            deliveryId,
            status: 'accepted',
            providerReference: 'provider-elsewhere',
          },
        },
      ),
      message: /lost the provider reference/,
    },
    {
      name: 'lost unknown-outcome reason',
      value: observation(
        providerUnknown({ reason: 'timed out' }),
        {
          persisted: {
            deliveryId,
            status: 'unknown',
            reason: 'different failure',
          },
        },
      ),
      message: /lost its reason/,
    },
  ])('rejects $name', ({ value, message }) => {
    expect(() =>
      assertProviderBoundary(value),
    ).toThrow(message);
  });

  it('integrates as a first-class law relation with receipt diagnostics', async () => {
    const broken = observation(providerAccepted(), {
      persisted: null,
    });
    const law = invariant({
      id: 'delivery.acceptance-is-durable',
      given: broken,
      run: value => value,
      must: providerBoundary(),
    });

    const result = await runLaw(law, {
      cache: false,
      receipts: false,
      seed: 17,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'accepted outcome has no durable local record',
    );
    expect(result.finding?.receipt.observations).toEqual(
      broken,
    );
  });
});
