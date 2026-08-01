# CLI plans, summaries, and verification

The CLI uses the same promotion engine and metrics model as `@rulereplay/core`.
There is no separate command-only implementation of tier policy.

## Configure one promotion plan

Runtime tiers and promotion plans belong to the project definition. They are
kept out of the frozen core configuration and its deterministic cache scope:

```ts
import {
  defineConfig,
  promotionPlan,
  pure,
} from '@rulereplay/core';
import type {
  RuleReplayProjectDefinition,
} from '@rulereplay/cli';
import {
  postgres,
} from '@rulereplay/postgres';

const postgresTier = () =>
  postgres({
    createDatabase,
    migrate: applyMigrations,
    migrationProof: {
      directory: 'prisma/migrations',
    },
    seed: seedWorld,
  });

export default {
  ...defineConfig({
    criticalCoverage: [
      'compliance-status',
      'audit-trail',
    ],
  }),
  tiers: {
    postgres: postgresTier,
  },
  promotionPlan: () =>
    promotionPlan({
      name: 'application assurance',
      tiers: [
        pure(),
        {
          tier: postgresTier(),
          concurrency: 4,
        },
      ],
    }),
} satisfies RuleReplayProjectDefinition;
```

With a configured plan, `rulereplay run` executes it stage by stage. Per-law
`promote` policies still decide whether later tiers run:

- `always`;
- `minimal-counterexamples`;
- `confirmed-postgres-failures`;
- `never`.

Each tier uses its own bounded worker pool and result ordering remains
deterministic. `rulereplay run --tier pure` is an explicit single-tier override
and bypasses the plan.

## Product summary

The text report counts each selected law once, even when the law executes in
several tiers. It reports:

- law totals by kind;
- passed, failed, cached, and skipped work by tier;
- wall-clock command duration;
- weighted cache hit rate;
- finding count and replay commands.

`--json` emits the same data model as a versioned `RunReport`, including
structured aggregate metrics and per-tier totals. This prevents text and
automation output from drifting.

```bash
npx rulereplay run
npx rulereplay run --tag critical
npx rulereplay run --tier postgres
npx rulereplay run --json
```

## Critical coverage

`criticalCoverage` names product capabilities that must be mapped by at least
one law:

```ts
invariant({
  id: 'compliance.missing-work-is-never-green',
  tags: ['critical'],
  covers: ['compliance-status'],
  // ...
});
```

With the default `failClosed: true`, `rulereplay verify` fails when:

- a law with a configured critical tag has no `covers` mapping;
- a configured critical coverage mapping is not named by any law;
- a realistic declared tier has no adapter;
- another static law or promotion mapping is invalid.

The verification result exposes exact covered and uncovered mappings for
automation.

## Replay and successful-repair evidence

Every replay writes `replay-result.json`, bound to the exact receipt and
classified as reproduced, passed-after-repair, failed-differently, or
execution-error. The Viewer uses that evidence for factual comparison.

A finding is not considered successfully repaired merely because someone
invoked replay. Only a passing replay also writes:

```text
.rulereplay/findings/RULEREPLAY-0001/replay-success.json
```

The private, versioned marker contains no world or credentials. It binds the
successful replay to the SHA-256 fingerprint of the exact receipt plus its law,
tier, seed, path, receipt version, runtime, and timestamp.

The success marker is monotonic: a failed replay never creates or deletes it.
Concurrent successful replays can safely replace it with equivalent success
evidence. If the receipt changes, either replay fingerprint no longer matches
and verification fails closed.

`rulereplay verify` scans every finding directory. It reports malformed receipts,
malformed or future replay evidence, mismatched evidence, and findings that
have never replayed successfully. Existing findings therefore require one
passing replay before verification can report:

```text
No uncovered critical laws.
No unreplayed findings.
RuleReplay verification passed.
```
