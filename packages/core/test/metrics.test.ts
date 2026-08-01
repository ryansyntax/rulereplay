import * as fc from 'fast-check';
import {
  MemoryCache,
  aggregateRunMetrics,
  clearRegistry,
  defineTier,
  invariant,
  promotionPlan,
  pure,
  runLaw,
  runPromotionPlan,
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

describe('run metrics', () => {
  it('exposes setup, execution, teardown, tier duration, and throughput', async () => {
    const lifecycle: string[] = [];
    const tier = defineTier({
      name: 'model',
      async setup() {
        lifecycle.push('setup');
        await new Promise<void>(resolve => {
          setImmediate(resolve);
        });
      },
      async execute(input) {
        lifecycle.push('execute');
        await new Promise<void>(resolve => {
          setImmediate(resolve);
        });
        return input.execute();
      },
      async teardown() {
        lifecycle.push('teardown');
        await new Promise<void>(resolve => {
          setImmediate(resolve);
        });
      },
    });
    const law = invariant({
      id: 'metrics.lifecycle-is-visible',
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const result = await runLaw(law, {
      tier,
      runs: 3,
      seed: 11,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('passed');
    expect(lifecycle).toEqual([
      'setup',
      'execute',
      'execute',
      'execute',
      'teardown',
    ]);
    expect(result.metrics).toEqual(
      expect.objectContaining({
        requestedRuns: 3,
        executedCases: 3,
        successfulCases: 3,
        shrinkDurationMs: 0,
        cache: {
          enabled: false,
          lookups: 0,
          hits: 0,
          hitRate: null,
        },
      }),
    );
    expect(result.metrics.setupDurationMs).toBeGreaterThan(0);
    expect(result.metrics.executionDurationMs).toBeGreaterThan(0);
    expect(result.metrics.teardownDurationMs).toBeGreaterThan(0);
    expect(result.metrics.tierDurationMs).toBeCloseTo(
      result.metrics.setupDurationMs +
        result.metrics.executionDurationMs +
        result.metrics.teardownDurationMs,
      10,
    );
    expect(result.metrics.totalDurationMs).toBeGreaterThanOrEqual(
      result.metrics.tierDurationMs,
    );
    expect(result.metrics.throughputPerSecond).toBeCloseTo(
      (3 * 1_000) / result.metrics.executionDurationMs,
      10,
    );
  });

  it('reports cache hit rate and aggregates it across results and tiers', async () => {
    const cache = new MemoryCache();
    const law = invariant({
      id: 'metrics.cache-rate-is-visible',
      behaviorFingerprint: 'metrics-cache-rate:v1',
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const first = await runLaw(law, {
      tier: pure(),
      runs: 4,
      seed: 17,
      cache,
      receipts: false,
    });
    const second = await runLaw(law, {
      tier: pure(),
      runs: 4,
      seed: 17,
      cache,
      receipts: false,
    });

    expect(first.metrics.cache).toEqual({
      enabled: true,
      lookups: 1,
      hits: 0,
      hitRate: 0,
    });
    expect(second.status).toBe('cached');
    expect(second.metrics).toEqual(
      expect.objectContaining({
        requestedRuns: 4,
        executedCases: 0,
        successfulCases: 0,
        tierDurationMs: 0,
        throughputPerSecond: 0,
        cache: {
          enabled: true,
          lookups: 1,
          hits: 1,
          hitRate: 1,
        },
      }),
    );

    const aggregate = aggregateRunMetrics([first, second]);
    expect(aggregate.cache).toEqual({
      enabled: true,
      lookups: 2,
      hits: 1,
      hitRate: 0.5,
    });
    expect(aggregate.executedCases).toBe(4);
    expect(aggregate.byTier.pure?.cache.hitRate).toBe(0.5);
  });

  it('reports shrink time and every executed shrink candidate', async () => {
    const law = invariant({
      id: 'metrics.shrinking-is-visible',
      given: fc.integer({ min: 0, max: 100 }),
      run: value => value,
      must: ({ result }) => {
        if (result !== 0) throw new Error('non-zero');
      },
    });
    const result = await runLaw(law, {
      runs: 100,
      seed: 20260725,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(result.metrics.executedCases).toBeGreaterThan(
      result.metrics.successfulCases,
    );
    expect(result.metrics.executedCases).toBe(
      result.metrics.successfulCases +
        result.finding!.receipt.shrink.count +
        1,
    );
    expect(result.metrics.shrinkDurationMs).toBe(
      result.finding!.receipt.shrink.durationMs,
    );
    expect(
      Number.isFinite(result.metrics.throughputPerSecond),
    ).toBe(true);
  });

  it('includes explicit zero metrics for skipped promotion tiers', async () => {
    const law = invariant({
      id: 'metrics.skipped-tier-is-explicit',
      given: true,
      tiers: {
        postgres: {
          promote: 'minimal-counterexamples',
        },
      },
      run: value => value,
      must: () => undefined,
    });
    const results = await runPromotionPlan([law], {
      plan: promotionPlan({
        tiers: [
          pure(),
          defineTier({
            name: 'postgres',
            authoritative: true,
            execute: input => input.execute(),
          }),
        ],
      }),
      runs: 1,
      seed: 3,
      cache: false,
      receipts: false,
    });
    const skipped = results[1]!;

    expect(skipped.status).toBe('skipped');
    expect(skipped.metrics).toEqual({
      requestedRuns: 0,
      executedCases: 0,
      successfulCases: 0,
      totalDurationMs: 0,
      setupDurationMs: 0,
      executionDurationMs: 0,
      teardownDurationMs: 0,
      tierDurationMs: 0,
      shrinkDurationMs: 0,
      throughputPerSecond: 0,
      cache: {
        enabled: false,
        lookups: 0,
        hits: 0,
        hitRate: null,
      },
    });
    expect(
      aggregateRunMetrics(results).byTier.postgres,
    ).toEqual(
      expect.objectContaining({
        results: 1,
        executedCases: 0,
        tierDurationMs: 0,
      }),
    );
  });
});
