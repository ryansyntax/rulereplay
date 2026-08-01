import {
  assertFencingTokens,
  clearRegistry,
  fencedMutation,
  fencingClaim,
  fencingTokens,
  invariant,
  runLaw,
} from '@rulereplay/core';
import type {
  FencingObservation,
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

const healthyObservation = (): FencingObservation => ({
  events: [
    fencingClaim({
      claimantId: 'worker-a',
      token: 41,
      accepted: true,
    }),
    fencedMutation({
      claimantId: 'worker-a',
      token: 41,
      operation: 'mark-reminder-sending',
      applied: true,
    }),
    fencingClaim({
      claimantId: 'worker-b',
      token: '42',
      accepted: true,
    }),
    fencedMutation({
      claimantId: 'worker-a',
      token: 41,
      operation: 'mark-reminder-sent',
      applied: false,
    }),
    fencedMutation({
      claimantId: 'worker-b',
      token: 42,
      operation: 'mark-reminder-sent',
      applied: true,
    }),
  ],
  current: {
    claimantId: 'worker-b',
    token: '42',
  },
});

describe('fencing-token assertions', () => {
  it('accepts mutations before supersession and rejects stale mutations after it', () => {
    expect(() =>
      assertFencingTokens(healthyObservation()),
    ).not.toThrow();
  });

  it('rejects a stale claimant that mutates after a newer token wins', () => {
    const broken = healthyObservation();
    const events = [...broken.events];
    events[3] = fencedMutation({
      claimantId: 'worker-a',
      token: 41,
      operation: 'mark-reminder-sent',
      applied: true,
    });

    expect(() =>
      assertFencingTokens({
        ...broken,
        events,
      }),
    ).toThrow(
      /Stale claimant "worker-a" applied "mark-reminder-sent".*worker-b.*42/,
    );
  });

  it.each([
    {
      name: 'a non-increasing accepted token',
      value: {
        events: [
          fencingClaim({
            claimantId: 'worker-a',
            token: 42,
            accepted: true,
          }),
          fencingClaim({
            claimantId: 'worker-b',
            token: 42,
            accepted: true,
          }),
        ],
        current: {
          claimantId: 'worker-b',
          token: 42,
        },
      } satisfies FencingObservation,
      message: /acquired non-increasing fencing token/,
    },
    {
      name: 'token use by a different claimant',
      value: {
        events: [
          fencingClaim({
            claimantId: 'worker-a',
            token: 42,
            accepted: true,
          }),
          fencedMutation({
            claimantId: 'worker-b',
            token: 42,
            operation: 'close-occurrence',
            applied: true,
          }),
        ],
        current: {
          claimantId: 'worker-a',
          token: 42,
        },
      } satisfies FencingObservation,
      message: /Stale claimant "worker-b"/,
    },
    {
      name: 'a mutation before any accepted claim',
      value: {
        events: [
          fencedMutation({
            claimantId: 'worker-a',
            token: 1,
            operation: 'close-occurrence',
            applied: true,
          }),
        ],
        current: null,
      } satisfies FencingObservation,
      message: /before any fencing claim won/,
    },
    {
      name: 'a contradictory persisted owner',
      value: {
        events: [
          fencingClaim({
            claimantId: 'worker-a',
            token: 42,
            accepted: true,
          }),
        ],
        current: {
          claimantId: 'worker-b',
          token: 42,
        },
      } satisfies FencingObservation,
      message: /Persisted fencing owner does not match/,
    },
    {
      name: 'an owner without an accepted claim',
      value: {
        events: [
          fencingClaim({
            claimantId: 'worker-a',
            token: 42,
            accepted: false,
          }),
        ],
        current: {
          claimantId: 'worker-a',
          token: 42,
        },
      } satisfies FencingObservation,
      message: /exists without an accepted claim/,
    },
  ])('rejects $name', ({ value, message }) => {
    expect(() =>
      assertFencingTokens(value),
    ).toThrow(message);
  });

  it('supports durable decimal strings beyond JavaScript safe integers', () => {
    const observation: FencingObservation = {
      events: [
        fencingClaim({
          claimantId: 'worker-a',
          token: '9007199254740993',
          accepted: true,
        }),
        fencingClaim({
          claimantId: 'worker-b',
          token: '9007199254740994',
          accepted: true,
        }),
      ],
      current: {
        claimantId: 'worker-b',
        token: '9007199254740994',
      },
    };
    expect(() =>
      assertFencingTokens(observation),
    ).not.toThrow();
  });

  it('fails closed on unsafe or ambiguous default token formats', () => {
    const invalid: FencingObservation = {
      events: [
        fencingClaim({
          claimantId: 'worker-a',
          token: '0042',
          accepted: true,
        }),
      ],
      current: {
        claimantId: 'worker-a',
        token: '0042',
      },
    };
    expect(() =>
      assertFencingTokens(invalid),
    ).toThrow(/canonical unsigned decimal/);
  });

  it('allows an explicit comparator for an application token format', () => {
    const observation: FencingObservation = {
      events: [
        fencingClaim({
          claimantId: 'worker-a',
          token: 'epoch-41',
          accepted: true,
        }),
        fencingClaim({
          claimantId: 'worker-b',
          token: 'epoch-42',
          accepted: true,
        }),
      ],
      current: {
        claimantId: 'worker-b',
        token: 'epoch-42',
      },
    };
    const compare = (left: number | string, right: number | string) =>
      Number(String(left).replace('epoch-', '')) -
      Number(String(right).replace('epoch-', ''));

    expect(() =>
      assertFencingTokens(observation, { compare }),
    ).not.toThrow();
  });

  it('integrates as a law relation and emits the stale mutation in its receipt', async () => {
    const broken = healthyObservation();
    const events = [...broken.events];
    events[3] = fencedMutation({
      claimantId: 'worker-a',
      token: 41,
      operation: 'mark-reminder-sent',
      applied: true,
    });
    const world = {
      ...broken,
      events,
    };
    const law = invariant({
      id: 'claims.stale-workers-cannot-mutate',
      given: world,
      run: value => value,
      must: fencingTokens(),
    });

    const result = await runLaw(law, {
      cache: false,
      receipts: false,
      seed: 42,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'Stale claimant "worker-a"',
    );
    expect(result.finding?.receipt.observations).toEqual({
      current: {
        claimantId: 'worker-b',
        token: '[REDACTED]',
      },
      events: world.events.map(event => ({
        ...event,
        token: '[REDACTED]',
      })),
    });
  });
});
