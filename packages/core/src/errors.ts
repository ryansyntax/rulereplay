import type { Receipt } from './types.js';

export class RuleReplayError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RuleReplayError';
  }
}

export class RuleReplayAssertionError extends RuleReplayError {
  constructor(
    message: string,
    readonly details?: unknown,
    options?: ErrorOptions,
  ) {
    super(message, 'RULEREPLAY_ASSERTION', options);
    this.name = 'RuleReplayAssertionError';
  }
}

export class RuleReplayConfigurationError extends RuleReplayError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'RULEREPLAY_CONFIGURATION', options);
    this.name = 'RuleReplayConfigurationError';
  }
}

export class RuleReplayFailpointError extends RuleReplayError {
  constructor(
    readonly failpoint: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(
      `Injected failure at failpoint "${failpoint}".`,
      'RULEREPLAY_FAILPOINT',
    );
    this.name = 'RuleReplayFailpointError';
  }
}

export class RuleReplayLawFailure extends RuleReplayError {
  constructor(readonly receipt: Receipt) {
    super(
      `Law "${receipt.lawId}" failed. Replay with: ${receipt.replay}. Open with: npx rulereplay open ${receipt.id}`,
      'RULEREPLAY_LAW_FAILURE',
    );
    this.name = 'RuleReplayLawFailure';
  }
}

export const toError = (value: unknown): Error => {
  if (value instanceof Error) return value;
  if (typeof value === 'string') return new Error(value);
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
};
