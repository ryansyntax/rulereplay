import type { ProtocolError } from '@rulereplay/protocol';

export class PhpWorkerError extends Error {
  readonly remoteName: string;
  readonly remoteStack?: string;
  readonly code?: string;

  constructor(
    error: ProtocolError,
    options: {
      readonly worker?: number;
      readonly cause?: unknown;
    } = {},
  ) {
    super(
      `${error.message}${
        options.worker === undefined
          ? ''
          : ` (PHP worker ${String(options.worker)})`
      }`,
      options.cause === undefined
        ? undefined
        : { cause: options.cause },
    );
    this.name = error.name || 'PhpWorkerError';
    this.remoteName = error.name;
    this.remoteStack = error.stack;
    this.code = error.code;
    if (error.stack) {
      this.stack = `${this.stack ?? `${this.name}: ${this.message}`}\n--- PHP worker ---\n${error.stack}`;
    }
  }
}

export class PhpProtocolError extends Error {
  override readonly name = 'PhpProtocolError';
}
