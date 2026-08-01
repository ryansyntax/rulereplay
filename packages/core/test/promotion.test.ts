import * as fc from 'fast-check';
import {
  clearRegistry,
  defineTier,
  invariant,
  promotionPlan,
  pure,
  runPromotionPlan,
} from '@rulereplay/core';
import type {
  AnyLaw,
  Tier,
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

describe('multi-law promotion plans', () => {
  it('enforces minimal-counterexample, confirmed-postgres, always, and never policies', async () => {
    const executions: Array<{
      tier: string;
      lawId: string;
      world: unknown;
    }> = [];
    const recordingTier = (name: string): Tier =>
      defineTier({
        name,
        authoritative: name !== 'pure',
        async execute(input) {
          executions.push({
            tier: name,
            lawId: input.law.id,
            world: structuredClone(input.world),
          });
          return input.execute();
        },
      });
    const failing = invariant({
      id: 'promotion.contradiction-crosses-tiers',
      given: fc.integer({ min: 0, max: 100 }),
      tiers: {
        postgres: {
          promote: 'minimal-counterexamples',
        },
        route: {
          promote: 'confirmed-postgres-failures',
        },
      },
      run: value => value,
      must: ({ result }) => {
        if (result > 0) throw new Error('positive');
      },
    });
    const passing = invariant({
      id: 'promotion.passing-law-stays-cheap',
      given: 0,
      tiers: {
        postgres: {
          promote: 'minimal-counterexamples',
        },
        route: {
          promote: 'confirmed-postgres-failures',
        },
      },
      run: value => value,
      must: () => undefined,
    });
    const always = invariant({
      id: 'promotion.always-runs',
      given: true,
      tiers: {
        route: {
          promote: 'never',
        },
      },
      run: value => value,
      must: () => undefined,
    });
    const plan = promotionPlan({
      name: 'reliability ladder',
      tiers: [
        recordingTier('pure'),
        recordingTier('postgres'),
        recordingTier('route'),
      ],
    });

    const results = await runPromotionPlan(
      [failing, passing, always],
      {
        plan,
        runs: 100,
        seed: 99,
        cache: false,
        receipts: false,
      },
    );

    const forLaw = (lawId: string) =>
      results
        .filter(result => result.law.id === lawId)
        .map(result => ({
          tier: result.tier,
          status: result.status,
          world: result.finding?.receipt.world,
        }));
    expect(forLaw(failing.id)).toEqual([
      { tier: 'pure', status: 'failed', world: 1 },
      { tier: 'postgres', status: 'failed', world: 1 },
      { tier: 'route', status: 'failed', world: 1 },
    ]);
    expect(forLaw(passing.id)).toEqual([
      { tier: 'pure', status: 'passed', world: undefined },
      { tier: 'postgres', status: 'skipped', world: undefined },
      { tier: 'route', status: 'skipped', world: undefined },
    ]);
    expect(forLaw(always.id)).toEqual([
      { tier: 'pure', status: 'passed', world: undefined },
      { tier: 'postgres', status: 'passed', world: undefined },
      { tier: 'route', status: 'skipped', world: undefined },
    ]);
    expect(
      executions
        .filter(
          execution =>
            execution.lawId === failing.id &&
            execution.tier !== 'pure',
        )
        .map(execution => execution.world),
    ).toEqual([1, 1]);
    expect(
      executions.some(
        execution =>
          execution.lawId === passing.id &&
          execution.tier !== 'pure',
      ),
    ).toBe(false);
  });

  it('uses independent bounded worker pools and returns deterministic law-major results', async () => {
    const active = new Map<string, number>();
    const maximum = new Map<string, number>();
    const tier = (name: string): Tier =>
      defineTier({
        name,
        authoritative: name !== 'pure',
        async execute(input) {
          const next = (active.get(name) ?? 0) + 1;
          active.set(name, next);
          maximum.set(
            name,
            Math.max(maximum.get(name) ?? 0, next),
          );
          try {
            await new Promise<void>(resolve => {
              setImmediate(resolve);
            });
            return await input.execute();
          } finally {
            active.set(name, (active.get(name) ?? 1) - 1);
          }
        },
      });
    const laws: AnyLaw[] = Array.from(
      { length: 7 },
      (_, index) =>
        invariant({
          id: `pool.law-${index}`,
          given: index,
          run: value => value,
          must: () => undefined,
        }),
    );
    const plan = promotionPlan({
      name: 'bounded pools',
      tiers: [
        { tier: tier('pure'), concurrency: 3 },
        { tier: tier('postgres'), concurrency: 2 },
        { tier: tier('browser'), concurrency: 1 },
      ],
    });

    const results = await runPromotionPlan(laws, {
      plan,
      runs: 1,
      cache: false,
      receipts: false,
      seed: 7,
    });

    expect(Object.fromEntries(maximum)).toEqual({
      pure: 3,
      postgres: 2,
      browser: 1,
    });
    expect(
      results.map(result => `${result.law.id}:${result.tier}`),
    ).toEqual(
      laws.flatMap(law => [
        `${law.id}:pure`,
        `${law.id}:postgres`,
        `${law.id}:browser`,
      ]),
    );
  });

  it('derives omitted pool sizes from performance configuration', async () => {
    let active = 0;
    let maximum = 0;
    const tier = defineTier({
      name: 'postgres',
      authoritative: true,
      async execute(input) {
        active += 1;
        maximum = Math.max(maximum, active);
        try {
          await new Promise<void>(resolve => {
            setImmediate(resolve);
          });
          return await input.execute();
        } finally {
          active -= 1;
        }
      },
    });
    const laws = Array.from({ length: 5 }, (_, index) =>
      invariant({
        id: `configured-pool.law-${index}`,
        given: index,
        run: value => value,
        must: () => undefined,
      }),
    );

    await runPromotionPlan(laws, {
      plan: promotionPlan({
        tiers: [tier],
      }),
      config: {
        performance: {
          postgresWorkers: 2,
        },
      },
      runs: 1,
      cache: false,
      receipts: false,
      seed: 1,
    });

    expect(maximum).toBe(2);
  });

  it('validates reusable plan structure and runtime policies', async () => {
    expect(() =>
      promotionPlan({ tiers: [] }),
    ).toThrow(/requires at least one tier/);
    expect(() =>
      promotionPlan({
        tiers: [pure(), pure()],
      }),
    ).toThrow(/duplicate tier "pure"/);
    expect(() =>
      promotionPlan({
        tiers: [
          {
            tier: pure(),
            concurrency: 0,
          },
        ],
      }),
    ).toThrow(/positive integer concurrency/);

    const law = invariant({
      id: 'promotion.invalid-policy-fails-closed',
      given: true,
      tiers: {
        postgres: {
          promote: 'invented-policy',
        },
      } as never,
      run: value => value,
      must: () => undefined,
    });
    await expect(
      runPromotionPlan([law], {
        plan: promotionPlan({
          tiers: [pure(), defineTier({ name: 'postgres' })],
        }),
        cache: false,
        receipts: false,
      }),
    ).rejects.toThrow(/unsupported promotion policy/);
  });
});
