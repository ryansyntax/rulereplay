# Provider-boundary contracts

External providers create a dangerous ambiguity: a network call can succeed
remotely while local persistence fails, or the connection can end before the
application learns whether the provider accepted it. RuleReplay models these as
three distinct outcomes:

| Provider outcome | Required durable state | Retry rule |
| --- | --- | --- |
| `accepted` | Acceptance and provider reference, when supplied | Never retry |
| `rejected` and retryable | Rejection reason | Retry with the same delivery identity |
| `rejected` and terminal | Rejection reason | Never retry |
| `unknown` | Unknown reason | Retry with the same delivery identity |

`unknown` must never be converted into either accepted or rejected by guesswork.

## Stable delivery identity

Create an identity from the business occurrence, not the worker attempt:

```ts
const deliveryId = deliveryIdentity(
  'correction-reminder',
  {
    supplierId,
    correctionId,
    cooldownStart,
  },
);
```

The helper canonicalises the occurrence data and hashes it. Object key order
does not affect the result, and raw product identifiers are not embedded in the
output. Every provider attempt, persisted outcome, and retry must retain that
identity. Attempt identities are separate and unique.

## Law relation

Observe the complete boundary after the provider operation:

```ts
invariant({
  id: 'reminders.provider-outcomes-are-durable',
  given: reminderWorld(),
  run: sendReminderAndLoadBoundary,
  must: providerBoundary(),
});
```

The observation has a deliberately small contract:

```ts
type ProviderBoundaryObservation = {
  deliveryId: string;
  attempts: Array<{
    attemptId: string;
    deliveryId: string;
    outcome:
      | { status: 'accepted'; providerReference?: string }
      | { status: 'rejected'; reason: string; retryable: boolean }
      | { status: 'unknown'; reason: string };
  }>;
  persisted: {
    deliveryId: string;
    status: 'accepted' | 'rejected' | 'unknown';
    providerReference?: string;
    reason?: string;
  } | null;
  retry: {
    scheduled: boolean;
    deliveryId?: string;
  };
};
```

Use `providerAccepted`, `providerRejected`, and `providerUnknown` when adapting
an SDK response. `assertProviderBoundary` is available when a custom relation
or composite assertion needs the same proof directly.

The contract fails when:

- a provider outcome has no durable local record;
- durable status, provider reference, or reason contradicts the latest call;
- an attempt or retry changes the delivery identity;
- an attempt identity is reused;
- a known acceptance or terminal rejection is followed by another call;
- an accepted or terminally rejected delivery is retried;
- an unknown or retryable rejection has no durable retry.

Set `requireRetryForRetryable: false` only when another law proves retry
liveness independently. Identity and terminal-outcome checks remain enforced.
