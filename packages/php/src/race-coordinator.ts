import type {
  RunContext,
} from '@rulereplay/core';
import { PhpProtocolError } from './errors.js';

interface RaceAdmission {
  readonly identity: object;
  readonly count: number;
  readonly contenders: Set<number>;
  readonly completed: Set<number>;
  readonly ready: Promise<void>;
  resolveReady: () => void;
}

/**
 * Admits all contenders from one Core race case as a unit.
 *
 * PHP contenders use stable worker slots. Without case-level admission, two
 * concurrent races could enqueue opposite cases first on different workers
 * and deadlock while both wait at a cross-worker checkpoint.
 */
export class RaceCaseCoordinator {
  private readonly byIdentity =
    new WeakMap<object, RaceAdmission>();
  private readonly waiting: RaceAdmission[] = [];
  private active?: RaceAdmission;

  async enter(
    context: RunContext & {
      readonly start: Promise<void>;
    },
    count: number,
    contender: number,
  ): Promise<() => void> {
    const identity = context.start;
    let admission = this.byIdentity.get(identity);
    if (!admission) {
      let resolveReady!: () => void;
      const ready = new Promise<void>(resolve => {
        resolveReady = resolve;
      });
      admission = {
        identity,
        count,
        contenders: new Set(),
        completed: new Set(),
        ready,
        resolveReady,
      };
      this.byIdentity.set(identity, admission);
      this.waiting.push(admission);
    }
    if (admission.count !== count) {
      throw new PhpProtocolError(
        'One PHP race case declared inconsistent contender counts.',
      );
    }
    if (
      !Number.isSafeInteger(contender) ||
      contender < 0 ||
      contender >= count ||
      admission.contenders.has(contender)
    ) {
      throw new PhpProtocolError(
        `PHP race case received invalid contender ${String(contender)}.`,
      );
    }
    admission.contenders.add(contender);
    this.drain();
    await admission.ready;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      admission!.completed.add(contender);
      if (
        this.active === admission &&
        admission!.completed.size ===
          admission!.count
      ) {
        this.active = undefined;
        this.byIdentity.delete(admission!.identity);
        this.drain();
      }
    };
  }

  private drain(): void {
    if (this.active) return;
    const index = this.waiting.findIndex(
      admission =>
        admission.contenders.size === admission.count,
    );
    if (index < 0) return;
    const [admission] = this.waiting.splice(index, 1);
    if (!admission) return;
    this.active = admission;
    admission.resolveReady();
  }
}
