import type {
  LawRunMetrics,
  LawRunResult,
  RunCacheMetrics,
  RunMetrics,
  RunMetricTotals,
} from './types.js';

export interface LawRunMetricInput {
  readonly requestedRuns: number;
  readonly executedCases: number;
  readonly successfulCases: number;
  readonly totalDurationMs: number;
  readonly setupDurationMs: number;
  readonly executionDurationMs: number;
  readonly teardownDurationMs: number;
  readonly shrinkDurationMs: number;
  readonly cacheEnabled: boolean;
  readonly cacheLookups: number;
  readonly cacheHits: number;
}

const rate = (
  numerator: number,
  denominator: number,
): number | null =>
  denominator === 0 ? null : numerator / denominator;

const cacheMetrics = (
  enabled: boolean,
  lookups: number,
  hits: number,
): RunCacheMetrics => ({
  enabled,
  lookups,
  hits,
  hitRate: rate(hits, lookups),
});

export const createLawRunMetrics = (
  input: LawRunMetricInput,
): LawRunMetrics => {
  const tierDurationMs =
    input.setupDurationMs +
    input.executionDurationMs +
    input.teardownDurationMs;
  return {
    requestedRuns: input.requestedRuns,
    executedCases: input.executedCases,
    successfulCases: input.successfulCases,
    totalDurationMs: input.totalDurationMs,
    setupDurationMs: input.setupDurationMs,
    executionDurationMs: input.executionDurationMs,
    teardownDurationMs: input.teardownDurationMs,
    tierDurationMs,
    shrinkDurationMs: input.shrinkDurationMs,
    throughputPerSecond:
      input.executionDurationMs > 0
        ? (input.executedCases * 1_000) /
          input.executionDurationMs
        : 0,
    cache: cacheMetrics(
      input.cacheEnabled,
      input.cacheLookups,
      input.cacheHits,
    ),
  };
};

export const skippedLawRunMetrics = (): LawRunMetrics =>
  createLawRunMetrics({
    requestedRuns: 0,
    executedCases: 0,
    successfulCases: 0,
    totalDurationMs: 0,
    setupDurationMs: 0,
    executionDurationMs: 0,
    teardownDurationMs: 0,
    shrinkDurationMs: 0,
    cacheEnabled: false,
    cacheLookups: 0,
    cacheHits: 0,
  });

const totals = (
  metrics: readonly LawRunMetrics[],
): RunMetricTotals => {
  const sum = (
    select: (value: LawRunMetrics) => number,
  ): number =>
    metrics.reduce(
      (total, value) => total + select(value),
      0,
    );
  const executionDurationMs = sum(
    value => value.executionDurationMs,
  );
  const executedCases = sum(value => value.executedCases);
  const cacheLookups = sum(
    value => value.cache.lookups,
  );
  const cacheHits = sum(value => value.cache.hits);
  return {
    results: metrics.length,
    requestedRuns: sum(value => value.requestedRuns),
    executedCases,
    successfulCases: sum(value => value.successfulCases),
    totalDurationMs: sum(value => value.totalDurationMs),
    setupDurationMs: sum(value => value.setupDurationMs),
    executionDurationMs,
    teardownDurationMs: sum(
      value => value.teardownDurationMs,
    ),
    tierDurationMs: sum(value => value.tierDurationMs),
    shrinkDurationMs: sum(
      value => value.shrinkDurationMs,
    ),
    throughputPerSecond:
      executionDurationMs > 0
        ? (executedCases * 1_000) / executionDurationMs
        : 0,
    cache: cacheMetrics(
      metrics.some(value => value.cache.enabled),
      cacheLookups,
      cacheHits,
    ),
  };
};

export const aggregateRunMetrics = (
  results: readonly LawRunResult[],
): RunMetrics => {
  const grouped = new Map<string, LawRunMetrics[]>();
  for (const result of results) {
    const values = grouped.get(result.tier) ?? [];
    values.push(result.metrics);
    grouped.set(result.tier, values);
  }
  return {
    ...totals(results.map(result => result.metrics)),
    byTier: Object.freeze(
      Object.fromEntries(
        [...grouped.entries()].map(([tier, values]) => [
          tier,
          totals(values),
        ]),
      ),
    ),
  };
};
