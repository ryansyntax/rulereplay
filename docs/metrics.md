# Run metrics

Every `LawRunResult` includes structured metrics:

```ts
type LawRunMetrics = {
  requestedRuns: number;
  executedCases: number;
  successfulCases: number;
  totalDurationMs: number;
  setupDurationMs: number;
  executionDurationMs: number;
  teardownDurationMs: number;
  tierDurationMs: number;
  shrinkDurationMs: number;
  throughputPerSecond: number;
  cache: {
    enabled: boolean;
    lookups: number;
    hits: number;
    hitRate: number | null;
  };
};
```

Definitions are intentionally explicit:

- `executedCases` counts every property execution, including the initial
  failing case and accepted or rejected shrink candidates that fast-check
  executes.
- `successfulCases` counts cases that completed the law assertion.
- `tierDurationMs` is setup + execution + teardown for the adapter.
- `totalDurationMs` also includes cache, diagnostics, receipt, and runner
  overhead.
- `shrinkDurationMs` starts at the first generated contradiction and ends when
  shrinking finishes.
- `throughputPerSecond` is executed cases divided by execution duration. A
  cached or skipped result executes no cases and reports zero throughput.
- Cache hit rate is `null` when caching is disabled or no lookup occurred.

Setup and teardown are measured only when the tier defines those hooks. Skipped
tiers expose a complete zero metric object rather than omitting metrics.

## Aggregation

Use `aggregateRunMetrics` for a law list or promotion-plan result:

```ts
const results = await runPromotionPlan(laws, { plan });
const metrics = aggregateRunMetrics(results);

console.log(metrics.throughputPerSecond);
console.log(metrics.cache.hitRate);
console.log(metrics.byTier.postgres.setupDurationMs);
```

Durations aggregate as work time, not wall-clock time: concurrent law durations
are summed. This is suitable for throughput, cost comparison, and per-tier
attribution. A CLI or benchmark that needs end-to-end latency should measure
the surrounding command separately.

Aggregate throughput is weighted by cases and execution time; cache rate is
weighted by lookups. Averaging per-law rates would give small laws the same
weight as large ones and is deliberately avoided.

Metrics are evidence, not performance assertions. Repeatable benchmark
commands enforce broad guardrails separately from unit tests. See
[Performance benchmarks](benchmarks.md).
