import {
  RULEREPLAY_WORKER_PROTOCOL,
  RULEREPLAY_WORKER_PROTOCOL_VERSION,
  DEFAULT_PROTOCOL_MESSAGE_LIMIT,
} from './types.js';
import type {
  JsonValue,
  ProtocolError,
  ProtocolMessage,
} from './types.js';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

const record = (
  value: unknown,
  label: string,
): Record<string, unknown> => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new SyntaxError(
      `Invalid RuleReplay protocol ${label}: expected an object.`,
    );
  }
  return value as Record<string, unknown>;
};

const exactKeys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void => {
  const unknown = Object.keys(value).find(
    key => !allowed.includes(key),
  );
  if (unknown !== undefined) {
    throw new SyntaxError(
      `Invalid RuleReplay protocol ${label}: unexpected field "${unknown}".`,
    );
  }
};

const text = (
  value: unknown,
  label: string,
): string => {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0
  ) {
    throw new SyntaxError(
      `Invalid RuleReplay protocol ${label}: expected a non-empty string.`,
    );
  }
  return value;
};

const id = (value: unknown, label: string): string => {
  const output = text(value, label);
  if (!ID_PATTERN.test(output)) {
    throw new SyntaxError(
      `Invalid RuleReplay protocol ${label}: malformed identifier.`,
    );
  }
  return output;
};

const jsonValue = (
  value: unknown,
  label: string,
): JsonValue => {
  try {
    const rendered = JSON.stringify(value);
    if (rendered === undefined) throw new Error();
    return JSON.parse(rendered) as JsonValue;
  } catch {
    throw new SyntaxError(
      `Invalid RuleReplay protocol ${label}: expected JSON data.`,
    );
  }
};

const protocolError = (
  value: unknown,
): ProtocolError => {
  const input = record(value, 'error');
  exactKeys(
    input,
    ['name', 'message', 'stack', 'code', 'data'],
    'error',
  );
  return {
    name: text(input.name, 'error.name'),
    message: text(input.message, 'error.message'),
    ...(input.stack === undefined
      ? {}
      : { stack: text(input.stack, 'error.stack') }),
    ...(input.code === undefined
      ? {}
      : { code: text(input.code, 'error.code') }),
    ...(input.data === undefined
      ? {}
      : { data: jsonValue(input.data, 'error.data') }),
  };
};

export const protocolErrorFrom = (
  error: unknown,
): ProtocolError => {
  const current =
    error instanceof Error ? error : new Error(String(error));
  return {
    name: current.name || 'Error',
    message: current.message || String(error),
    ...(current.stack ? { stack: current.stack } : {}),
    ...('code' in current &&
    typeof (current as { code?: unknown }).code === 'string'
      ? { code: (current as { code: string }).code }
      : {}),
  };
};

export const protocolMessage = (
  fields:
    | Omit<
        Extract<ProtocolMessage, { type: 'request' }>,
        'protocol' | 'version'
      >
    | Omit<
        Extract<
          ProtocolMessage,
          { type: 'response'; ok: true }
        >,
        'protocol' | 'version'
      >
    | Omit<
        Extract<
          ProtocolMessage,
          { type: 'response'; ok: false }
        >,
        'protocol' | 'version'
      >
    | Omit<
        Extract<ProtocolMessage, { type: 'event' }>,
        'protocol' | 'version'
      >
    | Omit<
        Extract<
          ProtocolMessage,
          { type: 'event-result'; ok: true }
        >,
        'protocol' | 'version'
      >
    | Omit<
        Extract<
          ProtocolMessage,
          { type: 'event-result'; ok: false }
        >,
        'protocol' | 'version'
      >,
): ProtocolMessage => ({
  protocol: RULEREPLAY_WORKER_PROTOCOL,
  version: RULEREPLAY_WORKER_PROTOCOL_VERSION,
  ...fields,
}) as ProtocolMessage;

export const parseProtocolMessage = (
  line: string,
  options: {
    readonly maxBytes?: number;
  } = {},
): ProtocolMessage => {
  const maximum =
    options.maxBytes ?? DEFAULT_PROTOCOL_MESSAGE_LIMIT;
  if (
    !Number.isSafeInteger(maximum) ||
    maximum < 1
  ) {
    throw new TypeError(
      'RuleReplay protocol maxBytes must be a positive safe integer.',
    );
  }
  if (Buffer.byteLength(line, 'utf8') > maximum) {
    throw new SyntaxError(
      `RuleReplay protocol message exceeds ${String(maximum)} bytes.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new SyntaxError(
      'Invalid RuleReplay protocol JSON message.',
    );
  }
  const input = record(parsed, 'message');
  if (
    input.protocol !== RULEREPLAY_WORKER_PROTOCOL ||
    input.version !== RULEREPLAY_WORKER_PROTOCOL_VERSION
  ) {
    throw new SyntaxError(
      `Unsupported RuleReplay worker protocol ${String(input.protocol)}@${String(input.version)}.`,
    );
  }
  const type = input.type;
  if (type === 'request') {
    exactKeys(
      input,
      [
        'protocol',
        'version',
        'type',
        'id',
        'method',
        'params',
      ],
      'request',
    );
    return {
      protocol: RULEREPLAY_WORKER_PROTOCOL,
      version: RULEREPLAY_WORKER_PROTOCOL_VERSION,
      type,
      id: id(input.id, 'request.id'),
      method: text(input.method, 'request.method'),
      params: jsonValue(input.params, 'request.params'),
    };
  }
  if (type === 'event') {
    exactKeys(
      input,
      [
        'protocol',
        'version',
        'type',
        'id',
        'requestId',
        'event',
        'data',
      ],
      'event',
    );
    return {
      protocol: RULEREPLAY_WORKER_PROTOCOL,
      version: RULEREPLAY_WORKER_PROTOCOL_VERSION,
      type,
      id: id(input.id, 'event.id'),
      requestId: id(
        input.requestId,
        'event.requestId',
      ),
      event: text(input.event, 'event.event'),
      data: jsonValue(input.data, 'event.data'),
    };
  }
  if (type === 'response' || type === 'event-result') {
    if (typeof input.ok !== 'boolean') {
      throw new SyntaxError(
        `Invalid RuleReplay protocol ${type}: ok must be boolean.`,
      );
    }
    const common = {
      protocol: RULEREPLAY_WORKER_PROTOCOL,
      version: RULEREPLAY_WORKER_PROTOCOL_VERSION,
      type,
      id: id(input.id, `${type}.id`),
    } as const;
    if (input.ok) {
      exactKeys(
        input,
        [
          'protocol',
          'version',
          'type',
          'id',
          'ok',
          'result',
        ],
        type,
      );
      return {
        ...common,
        ok: true,
        result: jsonValue(
          input.result,
          `${type}.result`,
        ),
      };
    }
    exactKeys(
      input,
      [
        'protocol',
        'version',
        'type',
        'id',
        'ok',
        'error',
      ],
      type,
    );
    return {
      ...common,
      ok: false,
      error: protocolError(input.error),
    };
  }
  throw new SyntaxError(
    `Invalid RuleReplay protocol message type "${String(type)}".`,
  );
};
