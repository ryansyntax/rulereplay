# Fencing-token assertions

A lock lease or worker claim can expire while its original holder is still
running. A newer worker may then acquire the resource. Mutual exclusion alone
does not stop the old worker from committing late; the mutation itself must be
conditioned on a monotonically increasing fencing token.

RuleReplay observes the durable linearisation order:

```ts
const truth = {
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
      token: 42,
      accepted: true,
    }),
    fencedMutation({
      claimantId: 'worker-a',
      token: 41,
      operation: 'mark-reminder-sent',
      applied: false,
    }),
  ],
  current: {
    claimantId: 'worker-b',
    token: 42,
  },
};
```

Then use the relation on an invariant or race observation:

```ts
must: fencingTokens()
```

For an atomic law, select the relevant observed state explicitly:

```ts
must: fencingTokens(context => context.success)
```

The assertion proves:

- every accepted claim advances the token;
- an applied mutation belongs to the current claimant and exact token;
- the durable final owner matches the latest accepted claim;
- malformed tokens and invalid comparator results fail closed.

A stale mutation may appear in the history only with `applied: false`. A
mutation that occurred before a later claimant won remains valid because event
order is part of the evidence.

The default comparator accepts non-negative JavaScript safe integers and
canonical unsigned decimal strings. Decimal strings support PostgreSQL `bigint`
values without losing JSON precision. Applications with another JSON-safe
format can provide an explicit comparator.

The production write should enforce the same condition atomically. For example:

```sql
UPDATE reminder_occurrence
SET status = 'sent'
WHERE id = $1
  AND claimant_id = $2
  AND fencing_token = $3;
```

Record `applied: true` only when the affected-row count proves that this
predicate still held.
