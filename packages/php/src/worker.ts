import {
  spawn,
} from 'node:child_process';
import type {
  ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import {
  DEFAULT_PROTOCOL_MESSAGE_LIMIT,
  decodeProtocolValue,
  encodeProtocolValue,
  parseProtocolMessage,
  protocolErrorFrom,
  protocolMessage,
  validateWorkerHandshake,
} from '@rulereplay/protocol';
import type {
  JsonValue,
  ProtocolEvent,
  ProtocolMessage,
} from '@rulereplay/protocol';
import {
  PhpProtocolError,
  PhpWorkerError,
} from './errors.js';

export interface PhpWorkerOptions {
  readonly phpBinary: string;
  readonly workerPath: string;
  readonly projectPath: string;
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly startupTimeoutMs?: number;
  readonly requestTimeoutMs: number;
  readonly maxMessageBytes?: number;
  readonly workerIndex: number;
}

export type PhpWorkerEventHandler = (
  event: string,
  data: unknown,
) => unknown | Promise<unknown>;

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly eventHandler?: PhpWorkerEventHandler;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly signal?: AbortSignal;
  readonly onAbort?: () => void;
}

const REQUIRED_CAPABILITIES = Object.freeze([
  'manifest',
  'invoke',
  'probe.hit',
  'race.checkpoint',
  'shutdown',
]);

export class PhpWorker {
  private child?: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<
    string,
    PendingRequest
  >();
  private readonly decoder = new StringDecoder('utf8');
  private stdoutBuffer = '';
  private stderr = '';
  private nextRequest = 1;
  private tail: Promise<void> = Promise.resolve();
  private failure?: Error;
  private exitPromise?: Promise<void>;
  private resolveExit?: () => void;
  private closing = false;

  constructor(private readonly options: PhpWorkerOptions) {
    for (const [name, value] of [
      ['startupTimeoutMs', options.startupTimeoutMs ?? 10_000],
      ['requestTimeoutMs', options.requestTimeoutMs],
      [
        'maxMessageBytes',
        options.maxMessageBytes ??
          DEFAULT_PROTOCOL_MESSAGE_LIMIT,
      ],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new TypeError(
          `PHP ${name} must be a positive safe integer.`,
        );
      }
    }
    if (
      !Number.isSafeInteger(options.workerIndex) ||
      options.workerIndex < 0
    ) {
      throw new TypeError(
        'PHP workerIndex must be a non-negative safe integer.',
      );
    }
    if (
      (options.maxMessageBytes ??
        DEFAULT_PROTOCOL_MESSAGE_LIMIT) >
      DEFAULT_PROTOCOL_MESSAGE_LIMIT
    ) {
      throw new TypeError(
        `PHP maxMessageBytes cannot exceed the worker protocol limit of ${String(DEFAULT_PROTOCOL_MESSAGE_LIMIT)} bytes.`,
      );
    }
  }

  get index(): number {
    return this.options.workerIndex;
  }

  async start(): Promise<void> {
    if (this.child && !this.failure) return;
    if (this.child) {
      throw this.failure ??
        new PhpProtocolError('PHP worker cannot be restarted.');
    }
    const child = spawn(
      this.options.phpBinary,
      [
        this.options.workerPath,
        '--project',
        this.options.projectPath,
      ],
      {
        cwd: this.options.cwd,
        env: {
          ...process.env,
          ...this.options.env,
        },
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    this.child = child;
    this.exitPromise = new Promise(resolve => {
      this.resolveExit = resolve;
    });
    child.stdout.on('data', (chunk: Buffer) => {
      this.receive(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (this.stderr.length < 65_536) {
        this.stderr += chunk
          .toString('utf8')
          .slice(0, 65_536 - this.stderr.length);
      }
    });
    child.on('error', error => {
      this.terminate(
        new PhpProtocolError(
          `Unable to start PHP worker ${String(this.index)}: ${error.message}`,
          { cause: error },
        ),
      );
    });
    child.on('close', (code, signal) => {
      this.stdoutBuffer += this.decoder.end();
      if (
        this.stdoutBuffer.length > 0 &&
        !this.failure
      ) {
        this.failure = new PhpProtocolError(
          `PHP worker ${String(this.index)} closed with an unterminated protocol message.`,
        );
      }
      const expected =
        this.closing &&
        (code === 0 || signal === 'SIGTERM');
      if (!expected && !this.failure) {
        const diagnostics = this.stderr.trim();
        this.failure = new PhpProtocolError(
          `PHP worker ${String(this.index)} exited with code ${String(code)}${
            diagnostics ? `: ${diagnostics}` : '.'
          }`,
        );
      }
      if (this.failure) this.rejectPending(this.failure);
      this.resolveExit?.();
    });

    const handshake = validateWorkerHandshake(
      await this.request('handshake', {}, {
        timeoutMs: this.options.startupTimeoutMs ?? 10_000,
      }),
    );
    if (
      handshake.runtime.language !== 'php' ||
      REQUIRED_CAPABILITIES.some(
        capability =>
          !handshake.capabilities.includes(capability),
      )
    ) {
      this.terminate(
        new PhpProtocolError(
          `PHP worker ${String(this.index)} returned an incompatible handshake.`,
        ),
      );
      throw this.failure;
    }
  }

  request(
    method: string,
    params: unknown,
    options: {
      readonly eventHandler?: PhpWorkerEventHandler;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<unknown> {
    const scheduled = this.tail.then(
      () => this.sendRequest(method, params, options),
      () => this.sendRequest(method, params, options),
    );
    this.tail = scheduled.then(
      () => undefined,
      () => undefined,
    );
    return scheduled;
  }

  async close(): Promise<void> {
    if (!this.child || this.closing) {
      await this.exitPromise;
      return;
    }
    this.closing = true;
    if (!this.failure && this.child.exitCode === null) {
      try {
        await this.request('shutdown', {});
      } catch {
        // A failed worker has no reliable shutdown channel.
      }
    }
    if (this.child.exitCode === null) {
      const exited = await Promise.race([
        (this.exitPromise ?? Promise.resolve()).then(
          () => true,
        ),
        new Promise<false>(resolve => {
          const timer = setTimeout(
            () => resolve(false),
            1_000,
          );
          timer.unref?.();
        }),
      ]);
      if (!exited && this.child.exitCode === null) {
        this.child.kill('SIGTERM');
      }
    }
    await this.exitPromise;
  }

  private sendRequest(
    method: string,
    params: unknown,
    options: {
      readonly eventHandler?: PhpWorkerEventHandler;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    },
  ): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    if (!this.child || this.child.exitCode !== null) {
      return Promise.reject(
        new PhpProtocolError(
          `PHP worker ${String(this.index)} is not running.`,
        ),
      );
    }
    if (!method.trim()) {
      return Promise.reject(
        new TypeError('A PHP worker request requires a method.'),
      );
    }
    if (options.signal?.aborted) {
      return Promise.reject(
        options.signal.reason ??
          new Error('PHP worker request aborted.'),
      );
    }
    if (
      options.timeoutMs !== undefined &&
      (
        !Number.isSafeInteger(options.timeoutMs) ||
        options.timeoutMs < 1
      )
    ) {
      return Promise.reject(
        new TypeError(
          'PHP request timeoutMs must be a positive safe integer.',
        ),
      );
    }
    const id = `request:${String(this.index)}:${String(
      this.nextRequest,
    )}`;
    this.nextRequest += 1;

    return new Promise((resolve, reject) => {
      const timeoutMs =
        options.timeoutMs ??
        (method === 'manifest'
          ? (this.options.startupTimeoutMs ?? 10_000)
          : this.options.requestTimeoutMs);
      const timer = setTimeout(() => {
        const error = new PhpProtocolError(
          `PHP worker ${String(this.index)} timed out after ${String(
            timeoutMs,
          )}ms while running "${method}".`,
        );
        this.terminate(error);
      }, timeoutMs);
      timer.unref?.();
      const onAbort = options.signal
        ? () => {
            this.terminate(
              options.signal?.reason instanceof Error
                ? options.signal.reason
                : new PhpProtocolError(
                    'PHP worker request aborted.',
                  ),
            );
          }
        : undefined;
      if (onAbort) {
        options.signal?.addEventListener('abort', onAbort, {
          once: true,
        });
      }
      this.pending.set(id, {
        resolve,
        reject,
        timer,
        ...(options.eventHandler
          ? { eventHandler: options.eventHandler }
          : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(onAbort ? { onAbort } : {}),
      });
      try {
        this.write(
          protocolMessage({
            type: 'request',
            id,
            method,
            params: encodeProtocolValue(params),
          }),
        );
      } catch (error) {
        this.finish(id, error);
      }
    });
  }

  private receive(chunk: Buffer): void {
    if (this.failure) return;
    this.stdoutBuffer += this.decoder.write(chunk);
    const maximum =
      this.options.maxMessageBytes ??
      DEFAULT_PROTOCOL_MESSAGE_LIMIT;
    if (
      Buffer.byteLength(this.stdoutBuffer, 'utf8') >
        maximum &&
      !this.stdoutBuffer.includes('\n')
    ) {
      this.terminate(
        new PhpProtocolError(
          `PHP worker ${String(this.index)} emitted an oversized protocol line.`,
        ),
      );
      return;
    }
    let newline = this.stdoutBuffer.indexOf('\n');
    while (newline >= 0 && !this.failure) {
      const line = this.stdoutBuffer
        .slice(0, newline)
        .replace(/\r$/, '');
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      try {
        this.handleMessage(
          parseProtocolMessage(line, {
            maxBytes: maximum,
          }),
        );
      } catch (error) {
        this.terminate(
          error instanceof Error
            ? error
            : new PhpProtocolError(String(error)),
        );
      }
      newline = this.stdoutBuffer.indexOf('\n');
    }
  }

  private handleMessage(message: ProtocolMessage): void {
    if (message.type === 'response') {
      const pending = this.pending.get(message.id);
      if (!pending) {
        throw new PhpProtocolError(
          `PHP worker ${String(this.index)} returned an unknown response id.`,
        );
      }
      if (message.ok) {
        this.finish(
          message.id,
          undefined,
          decodeProtocolValue(message.result),
        );
      } else {
        this.finish(
          message.id,
          new PhpWorkerError(message.error, {
            worker: this.index,
          }),
        );
      }
      return;
    }
    if (message.type === 'event') {
      void this.handleEvent(message);
      return;
    }
    throw new PhpProtocolError(
      `PHP worker ${String(this.index)} emitted unexpected message type "${message.type}".`,
    );
  }

  private async handleEvent(
    message: ProtocolEvent,
  ): Promise<void> {
    const pending = this.pending.get(message.requestId);
    if (!pending) {
      this.terminate(
        new PhpProtocolError(
          `PHP worker ${String(this.index)} emitted an event for an unknown request.`,
        ),
      );
      return;
    }
    try {
      if (!pending.eventHandler) {
        throw new PhpProtocolError(
          `PHP worker ${String(this.index)} emitted unsupported event "${message.event}".`,
        );
      }
      const result = await pending.eventHandler(
        message.event,
        decodeProtocolValue(message.data),
      );
      this.write(
        protocolMessage({
          type: 'event-result',
          id: message.id,
          ok: true,
          result: encodeProtocolValue(result ?? null),
        }),
      );
    } catch (error) {
      try {
        this.write(
          protocolMessage({
            type: 'event-result',
            id: message.id,
            ok: false,
            error: protocolErrorFrom(error),
          }),
        );
      } catch (writeError) {
        this.terminate(
          writeError instanceof Error
            ? writeError
            : new PhpProtocolError(
                String(writeError),
              ),
        );
      }
    }
  }

  private write(message: ProtocolMessage): void {
    if (!this.child || this.child.stdin.destroyed) {
      throw new PhpProtocolError(
        `PHP worker ${String(this.index)} input is closed.`,
      );
    }
    const line = JSON.stringify(message);
    const maximum =
      this.options.maxMessageBytes ??
      DEFAULT_PROTOCOL_MESSAGE_LIMIT;
    if (Buffer.byteLength(line, 'utf8') > maximum) {
      throw new PhpProtocolError(
        `PHP worker ${String(this.index)} request exceeds ${String(maximum)} bytes.`,
      );
    }
    this.child.stdin.write(`${line}\n`, 'utf8');
  }

  private finish(
    id: string,
    error?: unknown,
    value?: unknown,
  ): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (pending.onAbort) {
      pending.signal?.removeEventListener(
        'abort',
        pending.onAbort,
      );
    }
    if (error === undefined) pending.resolve(value);
    else pending.reject(error);
  }

  private terminate(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.rejectPending(error);
    if (this.child?.exitCode === null) {
      this.child.kill('SIGTERM');
    }
  }

  private rejectPending(error: Error): void {
    for (const id of [...this.pending.keys()]) {
      this.finish(id, error);
    }
  }
}
