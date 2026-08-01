import {
  clearRegistry,
  race,
  raceSchedule,
  replayLaw,
  runLaw,
} from '@rulereplay/core';
import type {
  RaceScheduleEvidence,
  UnknownRecord,
} from '@rulereplay/core';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

type RaceWorld = {
  value: number;
  writes: number[];
};

const scheduledInterleaving = raceSchedule(
  [
    { contender: 0, checkpoint: 'after-read' },
    { contender: 1, checkpoint: 'after-read' },
    { contender: 1, checkpoint: 'before-write' },
    { contender: 0, checkpoint: 'before-write' },
  ],
  {
    name: 'lost-update interleaving',
    timeoutMs: 100,
  },
);

const contenders = {
  count: 2,
  async act(
    world: RaceWorld,
    {
      contender,
      checkpoint,
    }: {
      contender: number;
      checkpoint: (name: string) => Promise<void>;
    },
  ) {
    await checkpoint('after-read');
    const seen = world.value;
    await checkpoint('before-write');
    const wrote = seen + contender + 1;
    world.value = wrote;
    world.writes.push(contender);
    return {
      status: 202,
      contender,
      seen,
      wrote,
    };
  },
};

const scheduleEvidence = (
  history: readonly UnknownRecord[],
): RaceScheduleEvidence => {
  const entry = history.find(
    item => item.type === 'race-schedule',
  );
  expect(entry).toBeDefined();
  return entry!.evidence as RaceScheduleEvidence;
};

const contenderEvidence = (
  history: readonly UnknownRecord[],
): readonly UnknownRecord[] =>
  history.filter(item => item.type === 'contender');

describe('deterministic race schedules', () => {
  it('persists the barrier schedule and replays the same contender outcomes', async () => {
    const originalLaw = race<RaceWorld, RaceWorld>({
      id: 'counters.lost-update-is-replayable',
      given: {
        value: 0,
        writes: [],
      },
      schedule: scheduledInterleaving,
      contenders,
      observe: world => structuredClone(world),
      must: ({ observation }) => {
        if (observation.value !== 2) {
          throw new Error(
            `expected converged value 2, received ${observation.value}`,
          );
        }
      },
    });
    const original = await runLaw(originalLaw, {
      cache: false,
      receipts: false,
      seed: 73,
    });

    expect(original.status).toBe('failed');
    expect(original.finding?.receipt.world).toEqual({
      value: 0,
      writes: [],
    });
    expect(original.finding?.receipt.observations).toEqual({
      value: 1,
      writes: [1, 0],
    });
    const originalHistory =
      original.finding!.receipt.history;
    const originalSchedule =
      scheduleEvidence(originalHistory);
    expect(originalSchedule).toEqual(
      expect.objectContaining({
        version: 1,
        name: 'lost-update interleaving',
        planned: scheduledInterleaving.turns,
        released: scheduledInterleaving.turns,
        complete: true,
      }),
    );
    expect(
      contenderEvidence(originalHistory).map(
        entry => entry.value,
      ),
    ).toEqual([
      {
        status: 202,
        contender: 0,
        seen: 0,
        wrote: 1,
      },
      {
        status: 202,
        contender: 1,
        seen: 0,
        wrote: 2,
      },
    ]);

    clearRegistry();
    const replayTarget = race<RaceWorld, RaceWorld>({
      id: 'counters.lost-update-is-replayable',
      given: {
        value: 999,
        writes: [],
      },
      // Deliberately omit the schedule: replay must use the receipt.
      contenders,
      observe: world => structuredClone(world),
      must: ({ observation }) => {
        if (observation.value !== 2) {
          throw new Error(
            `expected converged value 2, received ${observation.value}`,
          );
        }
      },
    });
    const replayed = await replayLaw(
      replayTarget,
      original.finding!.receipt,
      {
        cache: false,
        receipts: false,
      },
    );

    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toEqual({
      value: 0,
      writes: [],
    });
    expect(replayed.finding?.receipt.observations).toEqual(
      original.finding?.receipt.observations,
    );
    const replayHistory =
      replayed.finding!.receipt.history;
    expect(
      scheduleEvidence(replayHistory).planned,
    ).toEqual(originalSchedule.planned);
    expect(
      scheduleEvidence(replayHistory).released,
    ).toEqual(originalSchedule.released);
    expect(
      contenderEvidence(replayHistory),
    ).toEqual(contenderEvidence(originalHistory));

    await expect(
      replayLaw(
        replayTarget,
        {
          ...original.finding!.receipt,
          history: [
            ...originalHistory,
            originalHistory.find(
              entry => entry.type === 'race-schedule',
            )!,
          ],
        },
        {
          cache: false,
          receipts: false,
        },
      ),
    ).rejects.toThrow(/multiple race schedule evidence/);
  });

  it('fails closed when a contender completes before a scheduled checkpoint', async () => {
    const law = race({
      id: 'races.missing-checkpoint-fails-closed',
      given: {},
      schedule: raceSchedule(
        [
          { contender: 0, checkpoint: 'claimed' },
          { contender: 1, checkpoint: 'claimed' },
        ],
        { timeoutMs: 50 },
      ),
      contenders: {
        count: 2,
        async act(_world, { contender, checkpoint }) {
          if (contender === 1) {
            await checkpoint('claimed');
          }
          return { status: 202 };
        },
      },
      observe: () => ({}),
      must: () => undefined,
    });
    const result = await runLaw(law, {
      cache: false,
      receipts: false,
      seed: 1,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'completed before scheduled checkpoint "claimed"',
    );
    expect(
      scheduleEvidence(
        result.finding!.receipt.history,
      ).complete,
    ).toBe(false);
  });

  it('rejects unscheduled checkpoints and out-of-range contenders', async () => {
    const unscheduled = race({
      id: 'races.unscheduled-checkpoint-fails',
      given: {},
      schedule: raceSchedule(
        [
          { contender: 0, checkpoint: 'expected' },
          { contender: 1, checkpoint: 'expected' },
        ],
        { timeoutMs: 50 },
      ),
      contenders: {
        count: 2,
        async act(_world, { checkpoint }) {
          await checkpoint('unexpected');
          return { status: 202 };
        },
      },
      observe: () => ({}),
      must: () => undefined,
    });
    const unscheduledResult = await runLaw(unscheduled, {
      cache: false,
      receipts: false,
      seed: 1,
    });
    expect(unscheduledResult.status).toBe('failed');
    expect(
      unscheduledResult.finding?.receipt.error.message,
    ).toContain('unscheduled checkpoint "unexpected"');

    clearRegistry();
    const outOfRange = race({
      id: 'races.schedule-contender-must-exist',
      given: {},
      schedule: raceSchedule([
        { contender: 2, checkpoint: 'expected' },
      ]),
      contenders: {
        count: 2,
        act: () => ({ status: 202 }),
      },
      observe: () => ({}),
      must: () => undefined,
    });
    const rangeResult = await runLaw(outOfRange, {
      cache: false,
      receipts: false,
      seed: 1,
    });
    expect(rangeResult.status).toBe('failed');
    expect(rangeResult.finding?.receipt.error.message).toContain(
      'references contender 2',
    );
  });

  it('awaits asynchronous winner classification exactly once per contender', async () => {
    const classified: number[] = [];
    const law = race({
      id: 'races.async-winner-classification',
      given: {},
      contenders: {
        count: 2,
        act: (_world, { contender }) => ({
          winner: contender === 0,
        }),
        async isWinner(outcome, context) {
          expect(context.lawId).toBe(
            'races.async-winner-classification',
          );
          classified.push(outcome.index);
          await Promise.resolve();
          return (
            outcome.status === 'fulfilled' &&
            (
              outcome.value as {
                winner: boolean;
              }
            ).winner
          );
        },
      },
      observe: () => ({}),
      must: ({ winners, losers }) => {
        expect(winners).toHaveLength(1);
        expect(losers).toHaveLength(1);
      },
    });

    const result = await runLaw(law, {
      cache: false,
      receipts: false,
      runs: 1,
      seed: 1,
    });

    expect(result.status).toBe('passed');
    expect(classified).toEqual([0, 1]);
  });

  it('validates schedule definitions before registration', () => {
    expect(() => raceSchedule([])).toThrow(
      /requires at least one turn/,
    );
    expect(() =>
      raceSchedule([
        { contender: -1, checkpoint: 'read' },
      ]),
    ).toThrow(/non-negative integer contender/);
    expect(() =>
      raceSchedule([
        { contender: 0, checkpoint: ' read ' },
      ]),
    ).toThrow(/unpadded checkpoint name/);
    expect(() =>
      raceSchedule(
        [{ contender: 0, checkpoint: 'read' }],
        { timeoutMs: 0 },
      ),
    ).toThrow(/positive integer/);
  });
});
