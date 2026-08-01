import {
  RuleReplayFailpointError,
  RuleReplayConfigurationError,
} from './errors.js';
import type {
  Awaitable,
  RuleReplayProbe,
  UnknownRecord,
} from './types.js';

export const noopRuleReplayProbe: RuleReplayProbe = Object.freeze({
  async hit(): Promise<void> {},
});

export interface ProbeHit {
  name: string;
  data?: UnknownRecord;
  at: string;
}

export class RecordingProbe implements RuleReplayProbe {
  readonly hits: ProbeHit[] = [];

  constructor(
    private readonly onHit?: (
      hit: ProbeHit,
    ) => Awaitable<void>,
  ) {}

  async hit(name: string, data?: UnknownRecord): Promise<void> {
    const hit = {
      name,
      ...(data ? { data } : {}),
      at: new Date().toISOString(),
    };
    this.hits.push(hit);
    await this.onHit?.(hit);
  }

  reached(name: string): boolean {
    return this.hits.some(hit => hit.name === name);
  }
}

export class FailpointProbe extends RecordingProbe {
  constructor(readonly target: string) {
    super(hit => {
      if (hit.name === target) {
        throw new RuleReplayFailpointError(hit.name, hit.data);
      }
    });
  }
}

export const failAt = (name: string): FailpointProbe =>
  new FailpointProbe(name);

export class ConcurrencyBarrier {
  private arrivals = 0;
  private released = false;
  private releasePromise: Promise<void>;
  private release!: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private timeoutError?: RuleReplayConfigurationError;
  readonly name: string;

  constructor(
    readonly parties: number,
    options: { timeoutMs?: number; name?: string } = {},
  ) {
    if (!Number.isInteger(parties) || parties < 1) {
      throw new RuleReplayConfigurationError(
        'A concurrency barrier requires at least one party.',
      );
    }
    this.releasePromise = new Promise(resolve => {
      this.release = resolve;
    });
    this.name = options.name ?? 'concurrency barrier';
    if (
      options.timeoutMs !== undefined &&
      (!Number.isInteger(options.timeoutMs) ||
        options.timeoutMs < 1)
    ) {
      throw new RuleReplayConfigurationError(
        'A concurrency barrier timeout must be a positive integer.',
      );
    }
    if (options.timeoutMs !== undefined) {
      this.timer = setTimeout(() => {
        this.timeoutError = new RuleReplayConfigurationError(
          `${this.name} timed out after ${options.timeoutMs}ms with ${this.arrivals}/${this.parties} parties.`,
        );
        this.open();
      }, options.timeoutMs);
      this.timer.unref?.();
    }
  }

  async arrive(): Promise<void> {
    if (this.released) {
      if (this.timeoutError) throw this.timeoutError;
      return;
    }
    this.arrivals += 1;
    if (this.arrivals >= this.parties) this.open();
    await this.releasePromise;
    if (this.timeoutError) throw this.timeoutError;
  }

  open(): void {
    if (this.released) return;
    this.released = true;
    if (this.timer) clearTimeout(this.timer);
    this.release();
  }

  get waiting(): number {
    return this.arrivals;
  }
}

export const pauseAt = (
  target: string,
  barrier: ConcurrencyBarrier,
): RecordingProbe =>
  new RecordingProbe(async hit => {
    if (hit.name === target) await barrier.arrive();
  });
