# Authoring laws

Good RuleReplay laws read like product guarantees and compare semantic truth.

## Start with the sentence

Write the guarantee before writing the generator:

```text
Missing applicable evidence can never produce GREEN.
```

Then encode only the dimensions that could falsify it. A smaller world shrinks
faster and produces a more useful receipt.

## Choose the narrowest law

- Use `invariant` for one truth across every world.
- Use `metamorph` for a named change that must preserve meaning.
- Use `parity` for independent representations of one truth.
- Use `atomic` for effects that form one business transition.
- Use `race` for callers that must converge.

Do not use parity merely to compare a production function with a copy of the
same algorithm. Authorities should derive their answer independently.

## Preserve exact identity

Generate repeated broad types with distinct stable IDs. Match by the strongest
identity available:

```text
requirementId → occurrenceId → siteId → broad type
```

If an old record lacks enough identity, preserve ambiguity in the observation.
Do not attach it to the first sibling.

## Observe product truth

Remove details that cannot affect the guarantee:

```ts
const truth = canonical({
  sort: ['missingRequirementIds'],
  omit: ['generatedAt', 'traceId'],
});
```

Avoid omitting identity, ownership, version, or time fields when those fields
determine meaning.

## Make transformations visible

Compose named transforms:

```ts
change: pipe(
  transform('rename label', renameLabel),
  transform('reverse order', reverseOrder),
  transform('add unrelated sibling', addSibling),
)
```

Every name is retained in a failing receipt.

## Design atomic probes

Place probes at stable business boundaries rather than arbitrary line numbers:

```text
submission.after-claim
submission.after-create
submission.before-compliance
submission.after-audit
submission.before-outbox
submission.before-commit
```

An injected failpoint must surface a failed outcome. A swallowed probe is a
failed proof. A post-commit failure requires an explicit
`allowCommittedOnFailure` policy.

## Preserve provider outcomes

Model provider acceptance, rejection, and ambiguity separately. Persist the
latest outcome before reporting worker success, and derive the delivery
identity from the business occurrence rather than the worker attempt.

Use `providerBoundary()` to reject missing receipts, contradictory persisted
states, duplicate calls after a terminal outcome, and retries that change
identity. See [Provider-boundary contracts](provider-boundaries.md).

## Fence every late write

When a lease can expire, record accepted claims and attempted mutations in
durable order. `fencingTokens()` permits an old claimant's earlier writes but
rejects any applied write after a newer token wins. The database update itself
must compare claimant and token atomically. See
[Fencing-token assertions](fencing-tokens.md).

## Design race winners

Return an outcome that clearly identifies winners and losers:

```ts
{ status: 202 } // winner
{ status: 429 } // loser
```

Observe durable state after every contender settles. Provider calls, audit
events, outbox rows, and active records often matter as much as winner count.

When order matters, use `raceSchedule()` and await named checkpoints at stable
read, claim, and write boundaries. Scheduled races fail closed on missing or
unexpected checkpoints, and replay uses the receipt's recorded schedule. See
[Deterministic race schedules](deterministic-races.md).

## Promote carefully

Explore hundreds of pure worlds, shrink the contradiction, then replay that
minimal world through PostgreSQL, a route, or a browser. Declare promotion on
the law and configure every realistic adapter explicitly.

## Review checklist

- Does the ID use lowercase product language?
- Does the description state the guarantee?
- Are critical laws mapped with `covers`?
- Are authorities genuinely independent?
- Are stable IDs present in the world and observation?
- Are incidental values canonicalized?
- Are transformations and failpoints named?
- Can the world be cloned, redacted, and serialized?
- Does the receipt contain enough information to replay the failure?
- Would weakening the law be visibly different from repairing the product?
