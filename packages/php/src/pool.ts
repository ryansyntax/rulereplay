import {
  encodeProtocolValue,
  validateProjectManifest,
} from '@rulereplay/protocol';
import type {
  RemoteInvocation,
  RemoteProjectManifest,
} from '@rulereplay/protocol';
import {
  PhpWorker,
} from './worker.js';
import type {
  PhpWorkerEventHandler,
  PhpWorkerOptions,
} from './worker.js';
import { PhpProtocolError } from './errors.js';

export interface PhpWorkerPoolOptions extends Omit<
  PhpWorkerOptions,
  'workerIndex'
> {
  readonly workers: number;
}

export class PhpWorkerPool {
  private readonly workers: PhpWorker[];
  private projectManifest?: RemoteProjectManifest;
  private started = false;
  private closed = false;

  constructor(
    private readonly options: PhpWorkerPoolOptions,
  ) {
    if (
      !Number.isSafeInteger(options.workers) ||
      options.workers < 1 ||
      options.workers > 32
    ) {
      throw new TypeError(
        'A PHP worker pool requires between 1 and 32 workers.',
      );
    }
    this.workers = Array.from(
      { length: options.workers },
      (_, workerIndex) =>
        new PhpWorker({
          ...options,
          workerIndex,
        }),
    );
  }

  get size(): number {
    return this.workers.length;
  }

  get manifest(): RemoteProjectManifest {
    if (!this.projectManifest) {
      throw new PhpProtocolError(
        'PHP worker pool has not loaded its manifest.',
      );
    }
    return this.projectManifest;
  }

  async start(): Promise<RemoteProjectManifest> {
    if (this.closed) {
      throw new PhpProtocolError(
        'PHP worker pool is already closed.',
      );
    }
    if (this.started) return this.manifest;
    this.started = true;
    try {
      await Promise.all(
        this.workers.map(worker => worker.start()),
      );
      const manifests = await Promise.all(
        this.workers.map(worker =>
          worker.request('manifest', {}),
        ),
      );
      const validated = manifests.map(
        validateProjectManifest,
      );
      const [first] = validated;
      if (!first) {
        throw new PhpProtocolError(
          'PHP worker pool returned no manifest.',
        );
      }
      const expected = JSON.stringify(
        encodeProtocolValue(first),
      );
      for (const manifest of validated.slice(1)) {
        if (
          JSON.stringify(encodeProtocolValue(manifest)) !==
          expected
        ) {
          throw new PhpProtocolError(
            'PHP workers returned inconsistent project manifests.',
          );
        }
      }
      this.projectManifest = first;
      return first;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async invoke(
    invocation: RemoteInvocation,
    options: {
      readonly affinity: string;
      readonly slot?: number;
      readonly eventHandler?: PhpWorkerEventHandler;
      readonly signal?: AbortSignal;
    },
  ): Promise<unknown> {
    await this.start();
    if (
      options.slot !== undefined &&
      (
        !Number.isSafeInteger(options.slot) ||
        options.slot < 0
      )
    ) {
      throw new TypeError(
        'A PHP worker slot must be a non-negative safe integer.',
      );
    }
    if (!options.affinity) {
      throw new TypeError(
        'A PHP worker invocation requires a non-empty affinity key.',
      );
    }
    const worker =
      options.slot === undefined
        ? this.workers[
            this.hash(options.affinity) %
              this.workers.length
          ]
        : this.workers[
            options.slot % this.workers.length
          ];
    if (!worker) {
      throw new PhpProtocolError(
        'PHP worker pool could not select a worker.',
      );
    }
    return worker.request('invoke', invocation, {
      ...(options.eventHandler
        ? { eventHandler: options.eventHandler }
        : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.allSettled(
      this.workers.map(worker => worker.close()),
    );
  }

  private hash(value: string): number {
    let hash = 2_166_136_261;
    for (const character of Buffer.from(value, 'utf8')) {
      hash ^= character;
      hash = Math.imul(hash, 16_777_619);
    }
    return hash >>> 0;
  }
}
