# @rulereplay/core

Framework-independent behavioural laws and the RuleReplay execution engine.

## Install

```bash
npm install --save-dev @rulereplay/core fast-check
```

## Example

```ts
import * as fc from 'fast-check';
import { invariant } from '@rulereplay/core';

export const totalsNeverGoNegative = invariant({
  id: 'billing.totals-never-go-negative',
  behaviorFingerprint: { billingRules: 'v1' },
  given: fc.record({
    subtotal: fc.nat(),
    discount: fc.nat(),
  }),
  run: ({ subtotal, discount }) =>
    Math.max(0, subtotal - discount),
  must: ({ result }) => {
    if (result < 0) throw new Error('Negative total');
  },
});
```

The package provides RuleReplay's five law kinds (`invariant`, `metamorph`,
`parity`, `atomic`, and `race`), generated-world helpers, relations,
observations, tiers, execution, versioned receipts, replay, caching, and
redaction.

Provider-boundary helpers model accepted, rejected, and unknown external
outcomes, deterministic delivery identities, durable receipts, and safe retry
semantics without adding another law kind.

Fencing-token helpers model ordered claims and mutations, support JSON-safe
PostgreSQL `bigint` tokens, and prove that a superseded claimant cannot apply a
late write.

Deterministic race schedules release named contender checkpoints in an exact
order, persist schedule and outcome evidence, and restore the recorded
interleaving during replay.

`createDeterministicCache()` exposes typed, independently versioned namespaces
for generated worlds, observations, schema metadata, migration state,
templates, and known-successful proofs. Scope and entry envelopes reject stale
or cross-namespace values. Known-success reuse is enabled only when the law
declares a complete `behaviorFingerprint`; custom pure tiers must declare one
as well.

`promotionPlan()` and `runPromotionPlan()` execute reusable multi-law tier
ladders with strict promotion policies, minimal-world replay, deterministic
result ordering, and independently bounded tier pools.

Every law result includes throughput, cache, shrink, setup, execution,
teardown, and tier-duration metrics. `aggregateRunMetrics()` returns weighted
totals and per-tier attribution.

Receipt v4 retains reversible canonical JSON and adds structured failure
identity, every shrink decision, transformed worlds, source/checkpoint/state
evidence, complexity, durable run identity, execution tiers, artifacts,
comparison scope, and product display labels. Accepted shrinks must preserve
the same failure identity. A SHA-256 manifest binds receipt sidecars, and
receipt-bound replay results distinguish reproduced, passed-after-repair,
failed-differently, and execution-error outcomes.

Values that cannot be revived losslessly fail closed. Redaction and
serialization use the same supported object boundary, so an unsupported
runtime value cannot become an unusable receipt. `readReceipt` and
`migrateReceipt` validate v4 and safely migrate supported v1, v2, and v3
receipts without inventing provenance or types an older schema did not record.

Requires Node.js 20.11 or newer. Licensed under MIT.
