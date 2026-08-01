# Deterministic race schedules

Starting promises together creates contention, but it does not preserve the
interleaving that exposed a failure. RuleReplay race schedules coordinate named
checkpoints so the same critical order can be written to a receipt and injected
again during replay.

## Declare the interleaving

```ts
const lostUpdate = raceSchedule(
  [
    { contender: 0, checkpoint: 'after-read' },
    { contender: 1, checkpoint: 'after-read' },
    { contender: 1, checkpoint: 'before-write' },
    { contender: 0, checkpoint: 'before-write' },
  ],
  {
    name: 'lost-update interleaving',
    timeoutMs: 1_000,
  },
);
```

Attach it to a race and await every checkpoint:

```ts
race({
  id: 'counters.concurrent-increments-converge',
  given: counterWorld(),
  schedule: lostUpdate,
  contenders: {
    count: 2,
    async act(world, { contender, checkpoint }) {
      const current = await readCounter(world);
      await checkpoint('after-read');

      const next = current + 1;
      await checkpoint('before-write');
      return writeCounter(world, contender, next);
    },
  },
  observe: loadCounterTruth,
  must: oneWinner(),
});
```

All contenders still start behind one common barrier. At each named checkpoint,
the scheduler waits until the next planned contender arrives and releases turns
in declared order.

## Fail-closed behaviour

A scheduled race fails when:

- a turn references a contender that does not exist;
- a contender reaches an unscheduled or malformed checkpoint;
- a contender completes before one of its planned checkpoints;
- checkpoint promises are not awaited sequentially;
- the next turn does not arrive before the bounded timeout.

Schedule functions may derive turns from the generated world and contender
count:

```ts
schedule: (world, count) =>
  raceSchedule(scheduleFor(world.mode, count))
```

The resolved schedule, actual arrival order, released turns, timeout, completion
state, and normalized contender outcomes are stored in receipt history.
Arrival order is diagnostic; released order is authoritative.

## Replay

`replayLaw` extracts a recorded schedule from the receipt and overrides the
law's current default schedule for that replay. This is intentional: the
receipt describes the interleaving being reproduced. The minimal input world
is captured before contenders mutate their shared working copy.

If schedule evidence is malformed or uses an unsupported version, replay fails
closed rather than falling back to uncontrolled concurrency.

Place checkpoints at stable business boundaries such as after a read, after a
claim, or before a conditional write. Avoid checkpoints tied to incidental line
numbers or internal helper calls.
