import {
  RuleReplayConfigurationError,
} from './errors.js';
import type {
  RaceSchedule,
  RaceScheduleEvidence,
  RaceCheckpointMetadata,
  RaceScheduleTurn,
  UnknownRecord,
} from './types.js';

export interface RaceScheduleOptions {
  readonly name?: string;
  readonly timeoutMs?: number;
}

const validateTurn = (
  turn: RaceScheduleTurn,
  index: number,
): void => {
  if (
    !Number.isInteger(turn.contender) ||
    turn.contender < 0
  ) {
    throw new RuleReplayConfigurationError(
      `Race schedule turn ${index} requires a non-negative integer contender.`,
    );
  }
  if (
    !turn.checkpoint.trim() ||
    turn.checkpoint.trim() !== turn.checkpoint
  ) {
    throw new RuleReplayConfigurationError(
      `Race schedule turn ${index} requires a visible, unpadded checkpoint name.`,
    );
  }
};

export const raceSchedule = (
  turns: readonly RaceScheduleTurn[],
  options: RaceScheduleOptions = {},
): RaceSchedule => {
  if (turns.length === 0) {
    throw new RuleReplayConfigurationError(
      'A deterministic race schedule requires at least one turn.',
    );
  }
  turns.forEach(validateTurn);
  const name = options.name ?? 'deterministic race';
  if (!name.trim() || name.trim() !== name) {
    throw new RuleReplayConfigurationError(
      'A deterministic race schedule requires a visible, unpadded name.',
    );
  }
  const timeoutMs = options.timeoutMs ?? 1_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new RuleReplayConfigurationError(
      'A deterministic race schedule timeout must be a positive integer.',
    );
  }
  return Object.freeze({
    __ruleReplayRaceSchedule: true as const,
    version: 1 as const,
    name,
    turns: Object.freeze(
      turns.map(turn =>
        Object.freeze({
          contender: turn.contender,
          checkpoint: turn.checkpoint,
        }),
      ),
    ),
    timeoutMs,
  });
};

interface Waiter {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly metadata?: RaceCheckpointMetadata;
}

const turnKey = (turn: RaceScheduleTurn): string =>
  `${turn.contender}\u0000${turn.checkpoint}`;

export class DeterministicRaceScheduler {
  private cursor = 0;
  private arrivalOrder = 0;
  private readonly arrivals: Array<
    RaceScheduleTurn & { order: number }
  > = [];
  private readonly released: RaceScheduleTurn[] = [];
  private readonly recordedEvents: UnknownRecord[] = [];
  private readonly waiters = new Map<string, Waiter[]>();
  private readonly pendingContenders = new Set<number>();
  private readonly completedContenders = new Set<number>();
  private failure?: RuleReplayConfigurationError;
  private readonly timer: ReturnType<typeof setTimeout>;

  constructor(
    readonly schedule: RaceSchedule,
    readonly contenderCount: number,
  ) {
    if (
      schedule.__ruleReplayRaceSchedule !== true ||
      schedule.version !== 1 ||
      !Array.isArray(schedule.turns)
    ) {
      throw new RuleReplayConfigurationError(
        'A resolved race schedule must be created by raceSchedule().',
      );
    }
    for (const [index, turn] of schedule.turns.entries()) {
      validateTurn(turn, index);
      if (turn.contender >= contenderCount) {
        throw new RuleReplayConfigurationError(
          `Race schedule turn ${index} references contender ${turn.contender}, but the race has ${contenderCount} contenders.`,
        );
      }
    }
    this.timer = setTimeout(() => {
      const next = this.schedule.turns[this.cursor];
      this.abort(
        new RuleReplayConfigurationError(
          `${this.schedule.name} timed out after ${this.schedule.timeoutMs}ms${
            next
              ? ` waiting for contender ${next.contender} at "${next.checkpoint}"`
              : ''
          }.`,
        ),
      );
    }, schedule.timeoutMs);
  }

  checkpoint(
    contender: number,
    checkpoint: string,
    metadata?: RaceCheckpointMetadata,
  ): Promise<void> {
    if (!checkpoint.trim() || checkpoint.trim() !== checkpoint) {
      return Promise.reject(
        new RuleReplayConfigurationError(
          `Race contender ${contender} reached an invalid checkpoint name.`,
        ),
      );
    }
    if (this.failure) return Promise.reject(this.failure);
    if (this.completedContenders.has(contender)) {
      const error = new RuleReplayConfigurationError(
        `Race contender ${contender} reached "${checkpoint}" after completing.`,
      );
      this.abort(error);
      return Promise.reject(error);
    }
    if (this.pendingContenders.has(contender)) {
      const error = new RuleReplayConfigurationError(
        `Race contender ${contender} reached "${checkpoint}" before awaiting its previous checkpoint.`,
      );
      this.abort(error);
      return Promise.reject(error);
    }

    const remaining = this.schedule.turns.slice(this.cursor);
    if (
      !remaining.some(
        turn =>
          turn.contender === contender &&
          turn.checkpoint === checkpoint,
      )
    ) {
      const error = new RuleReplayConfigurationError(
        `Race contender ${contender} reached unscheduled checkpoint "${checkpoint}".`,
      );
      this.abort(error);
      return Promise.reject(error);
    }

    this.arrivals.push({
      contender,
      checkpoint,
      order: this.arrivalOrder,
    });
    this.arrivalOrder += 1;
    this.pendingContenders.add(contender);

    return new Promise<void>((resolve, reject) => {
      const key = turnKey({ contender, checkpoint });
      const queue = this.waiters.get(key) ?? [];
      queue.push({
        resolve,
        reject,
        ...(metadata === undefined ? {} : { metadata }),
      });
      this.waiters.set(key, queue);
      this.drain();
    });
  }

  complete(contender: number): void {
    this.completedContenders.add(contender);
    if (this.failure) return;
    if (this.pendingContenders.has(contender)) {
      this.abort(
        new RuleReplayConfigurationError(
          `Race contender ${contender} completed without awaiting its checkpoint.`,
        ),
      );
      return;
    }
    const pendingTurn = this.schedule.turns
      .slice(this.cursor)
      .find(turn => turn.contender === contender);
    if (pendingTurn) {
      this.abort(
        new RuleReplayConfigurationError(
          `Race contender ${contender} completed before scheduled checkpoint "${pendingTurn.checkpoint}".`,
        ),
      );
      return;
    }
    if (
      this.completedContenders.size === this.contenderCount &&
      this.cursor < this.schedule.turns.length
    ) {
      this.abort(
        new RuleReplayConfigurationError(
          `${this.schedule.name} completed with unreached checkpoints.`,
        ),
      );
    }
  }

  assertComplete(): void {
    if (this.failure) throw this.failure;
    if (this.cursor !== this.schedule.turns.length) {
      throw new RuleReplayConfigurationError(
        `${this.schedule.name} completed only ${this.cursor}/${this.schedule.turns.length} scheduled turns.`,
      );
    }
  }

  evidence(): RaceScheduleEvidence {
    return {
      version: 1,
      name: this.schedule.name,
      planned: this.schedule.turns.map(turn => ({ ...turn })),
      arrivals: this.arrivals.map(arrival => ({
        ...arrival,
      })),
      released: this.released.map(turn => ({ ...turn })),
      timeoutMs: this.schedule.timeoutMs,
      complete:
        this.failure === undefined &&
        this.cursor === this.schedule.turns.length,
    };
  }

  history(): readonly UnknownRecord[] {
    return this.recordedEvents.map(event => ({ ...event }));
  }

  private drain(): void {
    if (this.failure) return;
    const expected = this.schedule.turns[this.cursor];
    if (!expected) {
      clearTimeout(this.timer);
      return;
    }
    const key = turnKey(expected);
    const queue = this.waiters.get(key);
    const waiter = queue?.shift();
    if (!waiter) return;
    if (queue?.length === 0) this.waiters.delete(key);
    this.pendingContenders.delete(expected.contender);
    this.released.push({ ...expected });
    const position = this.cursor;
    const metadata = waiter.metadata;
    this.recordedEvents.push({
      id:
        metadata?.id ??
        `checkpoint-${String(position + 1)}`,
      type: 'checkpoint',
      contender: expected.contender,
      checkpoint: expected.checkpoint,
      actor:
        metadata?.display?.actor ??
        `Contender ${String(expected.contender + 1)}`,
      label:
        metadata?.display?.label ??
        expected.checkpoint,
      meaningful:
        metadata?.display?.meaningful ?? true,
      ...(metadata?.source
        ? { source: { ...metadata.source } }
        : {}),
      ...(metadata?.state &&
      Object.hasOwn(metadata.state, 'before')
        ? { before: metadata.state.before }
        : {}),
      ...(metadata?.state &&
      Object.hasOwn(metadata.state, 'after')
        ? { after: metadata.state.after }
        : {}),
      ...(metadata?.state?.changedPaths
        ? {
            changedPaths: [
              ...metadata.state.changedPaths,
            ],
          }
        : {}),
    });
    this.cursor += 1;
    waiter.resolve();
    queueMicrotask(() => {
      this.drain();
    });
  }

  private abort(error: RuleReplayConfigurationError): void {
    if (this.failure) return;
    this.failure = error;
    clearTimeout(this.timer);
    for (const queue of this.waiters.values()) {
      for (const waiter of queue) waiter.reject(error);
    }
    this.waiters.clear();
    this.pendingContenders.clear();
  }
}

export const raceScheduleHistory = (
  evidence: RaceScheduleEvidence,
): UnknownRecord => ({
  type: 'race-schedule',
  evidence,
});

export const raceScheduleFromHistory = (
  history: readonly UnknownRecord[],
): RaceSchedule | undefined => {
  const entries = history.filter(
    item => item.type === 'race-schedule',
  );
  if (entries.length === 0) return undefined;
  if (entries.length > 1) {
    throw new RuleReplayConfigurationError(
      'Receipt contains multiple race schedule evidence entries.',
    );
  }
  const entry = entries[0]!;
  if (
    !entry.evidence ||
    typeof entry.evidence !== 'object' ||
    Array.isArray(entry.evidence)
  ) {
    throw new RuleReplayConfigurationError(
      'Receipt contains malformed race schedule evidence.',
    );
  }
  const evidence = entry.evidence as Record<string, unknown>;
  if (
    evidence.version !== 1 ||
    typeof evidence.name !== 'string' ||
    !Array.isArray(evidence.planned) ||
    typeof evidence.timeoutMs !== 'number'
  ) {
    throw new RuleReplayConfigurationError(
      'Receipt contains unsupported race schedule evidence.',
    );
  }
  const turns = evidence.planned.map((value, index) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    ) {
      throw new RuleReplayConfigurationError(
        `Receipt race schedule turn ${index} is malformed.`,
      );
    }
    const turn = value as Record<string, unknown>;
    if (
      typeof turn.contender !== 'number' ||
      typeof turn.checkpoint !== 'string'
    ) {
      throw new RuleReplayConfigurationError(
        `Receipt race schedule turn ${index} is malformed.`,
      );
    }
    return {
      contender: turn.contender,
      checkpoint: turn.checkpoint,
    };
  });
  return raceSchedule(turns, {
    name: evidence.name,
    timeoutMs: evidence.timeoutMs,
  });
};
