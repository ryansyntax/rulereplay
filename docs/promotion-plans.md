# Promotion plans and tier pools

A promotion plan is a reusable execution ladder for many laws. RuleReplay
executes it one tier at a time and gives every tier an independent bounded
worker pool.

```ts
const plan = promotionPlan({
  name: 'application assurance',
  tiers: [
    { tier: pure(), concurrency: 8 },
    { tier: postgresTier(), concurrency: 3 },
    { tier: routeTier(), concurrency: 2 },
    { tier: browserTier(), concurrency: 1 },
  ],
});

const results = await runPromotionPlan(laws, {
  plan,
  config,
});
```

When `concurrency` is omitted, RuleReplay uses `performance.pureWorkers`,
`performance.postgresWorkers`, and `performance.browserWorkers`. Other tier
names default to one worker. An explicit plan value takes precedence.

## Promotion policies

Each law controls its cost:

```ts
tiers: {
  pure: {
    runs: 1_000,
  },
  postgres: {
    runs: 20,
    promote: 'minimal-counterexamples',
  },
  route: {
    promote: 'confirmed-postgres-failures',
  },
  browser: {
    promote: 'never',
  },
}
```

The engine enforces:

- `always`: run the law in that tier;
- `minimal-counterexamples`: skip unless an earlier tier failed, then replay
  the smallest recorded world;
- `confirmed-postgres-failures`: skip unless PostgreSQL failed, then replay the
  PostgreSQL counterexample;
- `never`: always skip.

Unsupported runtime values fail closed. A downstream replay retains the
receipt's seed, path, generated world, and deterministic race schedule.

## Scheduling and results

All runnable laws in one tier settle before the next tier starts. This prevents
an unconstrained browser stage from overlapping a broad pure exploration and
makes resource usage predictable.

Execution is concurrent, but returned results are deterministic: input-law
order first, plan-tier order second. Skipped tiers have explicit results rather
than disappearing. Filters for law ID and tag run before planning.

`runLawTiers` is the one-law convenience wrapper and delegates to the same
planner, so promotion semantics have one implementation.

Tier adapters remain responsible for isolating each execution. PostgreSQL uses
one disposable database per case; Playwright uses one browser context per case
while safely sharing the launched browser.
