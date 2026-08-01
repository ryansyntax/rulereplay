# How RuleReplay works

RuleReplay turns an explicit behavioural guarantee into a repeatable search for
contradictions.

The shortest useful mental model is:

```text
Load laws
  → choose a tier and deterministic seed
  → generate a product-shaped world
  → execute the application
  → observe the product truth
  → check the law
  → shrink a failure while preserving its identity
  → write a receipt
  → replay the exact proof later
```

RuleReplay does not inspect an application and guess its business rules. A law
author supplies the guarantee, the scenario source, and the application
behaviour to execute. RuleReplay supplies the generation, isolation, shrinking,
evidence, promotion, and replay machinery.

## 1. A run loads the project and its laws

A run usually starts with:

```bash
npx rulereplay run
```

The CLI loads `rulereplay.config.ts`, finds the configured law files, imports
them, and registers the laws they export. A run can select every law, one law
ID, or a tag:

```bash
npx rulereplay run
npx rulereplay run checkout.receipt-matches-cart
npx rulereplay run --tag critical
```

Every law contains four core decisions:

```ts
invariant({
  id: "refunds.never-exceed-capture",
  given: refundWorld,
  run: issueRefund,
  observe: refundTruth,
  must: refundNeverExceedsCapture,
});
```

- `given` describes the worlds or scenarios to try.
- `run`, `authorities`, `act`, or `contenders` connects the law to application
  behaviour.
- `observe` extracts the product truth that matters to the guarantee.
- `must` expresses the guarantee as an assertion or built-in relation.

Defining a law also gives it a stable product-language ID. The ID is used to
select the law, identify findings, and ensure a receipt is replayed against the
correct current law.

## 2. RuleReplay resolves the execution tier

The same law may run through a pure function, a model, a disposable database, a
route, a worker, or a browser. A tier owns the application boundary:

```text
Pure → Model → PostgreSQL or MySQL → Route → Worker → Browser
```

The tier may:

1. Set up isolated infrastructure.
2. Bind the generated world to that infrastructure.
3. Wrap execution through the real application boundary.
4. Collect environment evidence.
5. Tear the infrastructure down.

RuleReplay does not treat a tier name as proof. An authoritative tier must be
backed by an explicit adapter and execution boundary. This prevents an in-memory
function call from being labelled as PostgreSQL, route, worker, or browser
evidence.

Before executing generated cases, RuleReplay chooses the configured run count
and an integer seed. Supplying a seed makes the generated sequence repeatable:

```bash
npx rulereplay run --seed 20260725
```

## 3. The `given` value supplies scenarios

The `given` field can be a generated arbitrary, a factory, or a fixed value.

### Generated worlds

Generated worlds are the main search mode:

```ts
const refundWorld = generatedWorld({
  capturedCents: between(1, 100_000),
  requestedRefundCents: between(0, 150_000),
  priorRefunds: collection(refundArbitrary, {
    min: 0,
    max: 8,
    display: {
      singular: "prior refund",
      plural: "prior refunds",
    },
  }),
  expedited: sometimes(),
});
```

RuleReplay accepts native `fast-check` arbitraries and provides helpers that
keep generators in product language:

| Helper                      | Scenario dimension                                    |
| --------------------------- | ----------------------------------------------------- |
| `between(min, max)`         | An integer inside a boundary                          |
| `collection(item, options)` | A variable-sized collection                           |
| `sometimes(...)`            | An optional or occasional condition                   |
| `generatedWorld({...})`     | A product-shaped object assembled from generators     |
| `generatedHistory(...)`     | A sequence of events and its resulting states         |
| `riskWeighted(...)`         | Several scenario families with deliberate frequencies |

The seed drives deterministic pseudo-random choices. For each requested run,
the generator materializes one ordinary, cloneable world:

```ts
{
  capturedCents: 10_000,
  requestedRefundCents: 7_500,
  priorRefunds: [],
  expedited: false
}
```

Risk weighting changes how often a scenario family is selected. It does not
turn a passing sample into proof of universal correctness, and it does not
replace explicit edge-case modelling.

### Factory worlds

A factory creates a world for each run:

```ts
given: (context) => loadScenario(context.seed);
```

This is useful when construction needs code, but the resulting fixed world does
not carry a `fast-check` shrink tree. RuleReplay can execute and receipt it, but
cannot automatically simplify it.

### Fixed worlds

A literal world represents one explicit case:

```ts
given: {
  capturedCents: 10_000,
  requestedRefundCents: 10_001,
}
```

Fixed and factory worlds receive single-case shrink provenance with zero
accepted reductions. Automatic shrinking requires a generated arbitrary.

## 4. RuleReplay executes one isolated law case

The runner executes each world according to the law kind.

| Law         | Case execution                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------- |
| `invariant` | Run one behaviour, observe it, and assert a boundary.                                                                 |
| `metamorph` | Clone the world, apply named transformations, run before and after, then compare meaning.                             |
| `parity`    | Give independent clones to named authorities, observe each result, then compare them.                                 |
| `atomic`    | Observe an initial state, run a successful transition, then repeat from fresh state at every injected failpoint.      |
| `race`      | Release contenders together, coordinate optional named checkpoints, settle every outcome, then observe durable state. |

The ownership rules are deliberate:

- Parity authorities receive independent world clones so one authority cannot
  contaminate another.
- Atomic attempts receive a fresh clone or an explicit reset so every failpoint
  starts from the same state.
- Race contenders intentionally share one world because their interaction is
  the subject of the law.

The tier surrounds this case execution. Its teardown still runs when setup,
application execution, or the law fails.

## 5. Observation reduces output to product truth

Application functions often return framework objects, timestamps, trace IDs,
provider metadata, or rows in incidental order. A law should normally compare a
smaller semantic observation:

```ts
const refundTruth = (result: RefundResult) => ({
  capturedCents: result.payment.capturedCents,
  refundedCents: result.payment.refundedCents,
  status: result.refund.status,
});
```

Parity authorities can additionally canonicalize values:

```ts
observe: canonical({
  sort: ["lineItemSkus"],
  omit: ["traceId", "generatedAt"],
});
```

This makes the verdict about product meaning rather than incidental runtime
representation. Omitted and normalized paths remain explicit evidence; the
viewer does not guess which fields are unimportant.

## 6. The law decides whether the case is a contradiction

The `must` assertion receives the world, result, observation, and execution
context appropriate to its law kind. It either returns successfully or throws.

For example:

```ts
must: ({ observation }) => {
  if (observation.refundedCents > observation.capturedCents) {
    throw new Error("Refund exceeded the captured amount.");
  }
};
```

Built-in relations such as `agree()`, `unchanged()`, `allOrNothing()`,
`oneWinner()`, and `never()` perform the same role with structured product
semantics.

When the assertion passes, RuleReplay asks for another world. When it throws,
RuleReplay captures the world, result, observation, history, context, and error
as the first counterexample.

## 7. The first failure establishes a failure identity

A smaller input is useful only if it demonstrates the same contradiction.
RuleReplay therefore gives the first failure a structured identity containing:

```ts
{
  lawId: 'share.revocation-wins-over-download',
  relation: 'never',
  classification: 'assertion',
  paths: ['storage.signerCalls'],
}
```

The identity uses:

- The law ID.
- The relation name, or `custom` for a custom assertion.
- The error classification.
- The meaningful evidence paths carried by structured assertion details.

If no structured path is available, RuleReplay conservatively identifies the
failure against `observations`. Identity matching is exact and deterministic.

This prevents a smaller database connection error, timeout, or unrelated
assertion from replacing the original behavioural contradiction.

## 8. The generator proposes smaller candidates

An arbitrary contains both generation logic and a shrink tree. Its shrinker
knows how to propose simpler versions of values it created:

- Integers move toward their simplest permitted boundary.
- Collections try fewer items and then simpler items.
- Strings become shorter.
- Optional branches disappear.
- Object fields shrink through their own generators.
- Generated event histories try fewer and simpler events.
- Nested worlds shrink recursively.

Suppose the first failing world contains:

```ts
{
  documents: [document1, document2, document3, document4],
  recipients: [alice, bob, charlie],
  retryCount: 8,
}
```

The shrink tree may propose:

```text
4 documents · 3 recipients · 8 retries
        ↓
2 documents · 3 recipients · 8 retries
        ↓
1 document  · 2 recipients · 8 retries
        ↓
1 document  · 1 recipient  · 0 retries
```

These are candidates, not assumed reductions. RuleReplay executes the complete
law again for every candidate.

## 9. Every shrink candidate is classified

After a first failure, the runner treats each later generated execution as a
shrink attempt with one of three outcomes.

### No violation

The smaller candidate passes the law:

```text
candidate → application execution → law passes
```

The candidate is recorded as `no-violation` and rejected as a reduction.

### Different failure

The candidate fails, but its structured identity differs:

```text
original:  storage signing after revocation
candidate: database connection error
```

It is recorded as `different-failure` and rejected. A smaller unrelated failure
does not count as a smaller proof.

### Accepted

The candidate fails with the exact retained identity:

```text
same law
same relation
same classification
same meaningful paths
```

It is recorded as `accepted`, becomes the current best counterexample, and the
shrinker continues from it.

Conceptually, the process is:

```ts
let best = firstFailure;

for (const candidate of shrink(best.world)) {
  const result = await executeLaw(candidate);

  if (result.hasSameFailureIdentity(best)) {
    best = result;
  }
}
```

`fast-check` owns the real shrink-tree traversal. RuleReplay wraps the property
so only the original failure identity remains a failing property during that
traversal. Passing and differently failing candidates are rejected reductions.
Verbose shrink evidence records both the accepted chain and all classified
attempts.

## 10. What “smallest” means

Shrinking stops when the generator cannot offer another simpler candidate that
still produces the same identity.

For a law where only zero is permitted:

```ts
const onlyZero = invariant({
  id: "numbers.only-zero-is-allowed",
  given: fc.integer({ min: 0, max: 100 }),
  run: (value) => value,
  must: ({ result }) => {
    if (result !== 0) throw new Error("Non-zero value.");
  },
});
```

An illustrative shrink chain is:

```text
87 → 44 → 22 → 11 → 6 → 3 → 2 → 1
```

Zero cannot be accepted because it passes. One is the minimal counterexample
for this generator and failure.

“Minimal” means locally minimal according to the arbitrary's shrink tree. It is
not an exhaustive mathematical claim that no smaller representation exists
anywhere. Generator design therefore affects explanation quality as well as
search coverage.

### Worlds shrink; recorded history is not rewritten

RuleReplay primarily shrinks the generated world. A smaller world often
produces a shorter execution history naturally, but RuleReplay does not delete
recorded runtime events after the fact and claim the shortened history was
executed.

To shrink an action sequence or race schedule, make that sequence part of the
generated world, for example with `generatedHistory()` or a custom arbitrary,
and derive the race schedule from it. Every shorter sequence is then genuinely
rerun and checked.

The Viewer's “meaningful events” filter is presentation only. It can hide noise
without changing the underlying receipt or proof.

## 11. RuleReplay writes the finding receipt

After shrinking, the final failing world becomes the finding's counterexample.
The versioned receipt and its sidecars record:

- The original and minimal worlds.
- Every accepted reduction and classified shrink attempt.
- Generic and author-labelled complexity measurements.
- The failure identity.
- Results and semantic observations.
- Transformations, failpoints, race checkpoints, and event history.
- Explicitly observed state transitions and source locations.
- Seed and `fast-check` replay path.
- Execution-tier and environment evidence.
- Redaction metadata.
- Receipt and sidecar integrity hashes.
- The exact replay command.

Before files reach disk, RuleReplay applies configured redaction. The evidence
manifest then binds `receipt.json`, `world.json`, `observations.json`, and
`history.json` so modified or missing evidence remains visible.

The Viewer renders this validated evidence. It does not rerun the relation or
independently decide whether the law failed.

## 12. A minimal finding can be promoted

A promotion plan can search broadly in a cheap tier, then send the exact minimal
counterexample into realistic infrastructure:

```text
Generate and shrink in Pure
          ↓
Replay minimal world against PostgreSQL
          ↓
Replay it through the route
          ↓
Replay it in the browser
```

Promotion does not generate an unrelated replacement world at each tier.
Policies such as `minimal-counterexamples` call the replay path with the
receipt's saved world.

Each tier records its own result. A pure contradiction is not presented as
database or browser proof unless those tiers genuinely execute and confirm it.

## 13. Replay executes the saved proof once

Later, a developer can run:

```bash
npx rulereplay replay RULEREPLAY-0001
```

RuleReplay:

1. Loads and validates the finding receipt.
2. Finds the currently registered law with the same ID and kind.
3. Replaces scenario generation with the receipt's minimal world.
4. Restores a receipt-recorded race schedule when present.
5. Uses the receipt's seed and path.
6. Disables the success cache.
7. Executes exactly one case through the requested tier.
8. Binds the new replay evidence to the original receipt hash.
9. Compares the new outcome with the original failure identity.

The replay result is classified as:

| Outcome               | Meaning                                                |
| --------------------- | ------------------------------------------------------ |
| `reproduced`          | The exact saved world produced the same contradiction. |
| `passed-after-repair` | The original counterexample now satisfies the law.     |
| `failed-differently`  | Execution failed, but not for the original reason.     |
| `execution-error`     | Replay could not reach a valid law observation.        |

An ordinary command exit or unrelated error is never treated as successful
reproduction or repair verification.

## Complete example

Consider a race law:

```text
Once revocation commits, no new download URL may be minted.
```

The law author supplies a generated world containing shares, documents,
recipients, requests, and any generated schedule dimensions. For one world,
RuleReplay may execute:

```text
1. Download reads the share as active.
2. Download pauses before storage signing.
3. Revocation commits.
4. Download resumes.
5. Storage signer is called.
6. Download returns a redirect.
```

The `never()` relation reports a contradiction at
`storage.signerCalls`. That becomes the retained failure identity.

The generator then proposes worlds with fewer unrelated shares, documents,
recipients, actions, and schedule choices. RuleReplay reruns the full race for
each one:

```text
Original
8 contenders · 12 documents · 37 recorded events
        ↓ accepted: same storage-signing contradiction
4 contenders · 6 documents · 20 recorded events
        ↓ rejected: revocation no longer wins
        ↓ accepted: same storage-signing contradiction
2 contenders · 1 document · shortest generated schedule that still violates
```

The exact numbers depend on the generator and its shrink tree. The important
point is that each accepted line was executed and produced the same structured
failure. The final receipt preserves the minimal world and deterministic
checkpoint schedule, allowing replay after the implementation changes.

## The boundary between author and framework

The law author is responsible for:

- Stating the real product guarantee.
- Generating dimensions capable of falsifying it.
- Connecting execution to genuinely independent or realistic authorities.
- Observing the semantic product truth.
- Keeping generated worlds cloneable, serializable, redactable, and shrinkable.
- Placing stable failpoints and race checkpoints at meaningful boundaries.

RuleReplay is responsible for:

- Deterministic generation from the supplied arbitrary.
- Tier lifecycle and case isolation.
- Law-specific execution semantics.
- Failure capture and structured identity.
- Identity-preserving shrinking.
- Complete shrink provenance.
- Redacted, integrity-bound findings.
- Minimal-counterexample promotion.
- Exact replay and repair classification.
- Receipt-backed visual investigation.

That division is why RuleReplay can search deeply without pretending to know
the application's intent:

> The generator proposes worlds. The application executes them. The law judges
> them. The shrinker proposes smaller worlds. RuleReplay retains only reductions
> that preserve the exact contradiction, then saves the result as a replayable
> proof.

## Related documentation

- [Authoring laws](authoring-laws.md)
- [Architecture](architecture.md)
- [Deterministic race schedules](deterministic-races.md)
- [Promotion plans and tier pools](promotion-plans.md)
- [Receipt schema and evolution](receipts.md)
- [RuleReplay Viewer](viewer.md)
