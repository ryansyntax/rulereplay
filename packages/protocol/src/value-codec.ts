import type { JsonValue } from './types.js';

const TAG = '$ruleReplayProtocol';
const MAX_DEPTH = 64;
const CANONICAL_DATE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const isWellFormedUnicode = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (
        index + 1 >= value.length ||
        next < 0xdc00 ||
        next > 0xdfff
      ) {
        return false;
      }
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
};

type TaggedValue = {
  [TAG]: JsonValue[];
};

const tagged = (
  type: string,
  ...values: JsonValue[]
): TaggedValue => ({
  [TAG]: [type, ...values],
});

const typeName = (value: object): string => {
  const prototype = Object.getPrototypeOf(value);
  const descriptor =
    prototype === null
      ? undefined
      : Object.getOwnPropertyDescriptor(
          prototype,
          'constructor',
        );
  if (
    descriptor === undefined ||
    !('value' in descriptor) ||
    typeof descriptor.value !== 'function'
  ) {
    return 'unknown';
  }
  return descriptor.value.name || 'unknown';
};

const dataEntries = (
  value: object,
): Array<[string, unknown]> => {
  const entries: Array<[string, unknown]> = [];
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(
      value,
      key,
    );
    if (!descriptor?.enumerable) continue;
    if (typeof key !== 'string') {
      throw new TypeError(
        'RuleReplay protocol values cannot contain enumerable Symbol keys.',
      );
    }
    if (key.length === 0) {
      throw new TypeError(
        'RuleReplay protocol records require non-empty string keys.',
      );
    }
    if (!isWellFormedUnicode(key)) {
      throw new TypeError(
        'RuleReplay protocol record keys must be well-formed Unicode.',
      );
    }
    if (!('value' in descriptor)) {
      throw new TypeError(
        'RuleReplay protocol values cannot contain enumerable accessors.',
      );
    }
    entries.push([key, descriptor.value]);
  }
  return entries;
};

const bytesToBase64 = (
  value: ArrayBuffer | Uint8Array,
): string => {
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : value;
  return Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).toString('base64');
};

/**
 * Converts a language value into the portable JSON subset used on worker
 * transports. Cycles, functions, local identities, unsafe numbers, and
 * unsupported prototypes fail closed.
 */
export const encodeProtocolValue = (
  root: unknown,
): JsonValue => {
  const ancestors = new WeakSet<object>();

  const visit = (
    value: unknown,
    depth: number,
  ): JsonValue => {
    if (depth > MAX_DEPTH) {
      throw new TypeError(
        `RuleReplay protocol values cannot exceed ${String(MAX_DEPTH)} levels.`,
      );
    }
    if (
      value === null ||
      typeof value === 'boolean'
    ) {
      return value;
    }
    if (typeof value === 'string') {
      if (!isWellFormedUnicode(value)) {
        throw new TypeError(
          'RuleReplay protocol strings must be well-formed Unicode.',
        );
      }
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new TypeError(
          'RuleReplay protocol numbers must be finite.',
        );
      }
      if (!Number.isSafeInteger(value) && Number.isInteger(value)) {
        throw new TypeError(
          'RuleReplay protocol integers must be JavaScript-safe; use BigInt for wider values.',
        );
      }
      return Object.is(value, -0)
        ? tagged('number', '-0')
        : value;
    }
    if (typeof value === 'bigint') {
      return tagged('bigint', String(value));
    }
    if (
      value === undefined ||
      typeof value === 'function' ||
      typeof value === 'symbol'
    ) {
      throw new TypeError(
        `RuleReplay protocol values cannot contain ${typeof value}.`,
      );
    }
    if (typeof value !== 'object') {
      throw new TypeError(
        `Unsupported RuleReplay protocol value type ${typeof value}.`,
      );
    }
    if (ancestors.has(value)) {
      throw new TypeError(
        'RuleReplay protocol values cannot contain cycles.',
      );
    }
    ancestors.add(value);
    try {
      if (value instanceof Date) {
        if (Object.getPrototypeOf(value) !== Date.prototype) {
          throw new TypeError(
            'RuleReplay protocol values cannot contain Date subclasses.',
          );
        }
        const timestamp = value.getTime();
        if (Number.isNaN(timestamp)) {
          throw new TypeError(
            'RuleReplay protocol dates must be valid.',
          );
        }
        if (dataEntries(value).length > 0) {
          throw new TypeError(
            'RuleReplay protocol dates cannot contain enumerable extensions.',
          );
        }
        const rendered = value.toISOString();
        if (!CANONICAL_DATE.test(rendered)) {
          throw new TypeError(
            'RuleReplay protocol dates require a four-digit UTC year.',
          );
        }
        return tagged('date', rendered);
      }
      if (value instanceof ArrayBuffer) {
        if (Object.getPrototypeOf(value) !== ArrayBuffer.prototype) {
          throw new TypeError(
            'RuleReplay protocol values cannot contain ArrayBuffer subclasses.',
          );
        }
        return tagged('bytes', bytesToBase64(value));
      }
      if (value instanceof Uint8Array) {
        const validPrototype =
          Object.getPrototypeOf(value) === Uint8Array.prototype ||
          (Buffer.isBuffer(value) &&
            Object.getPrototypeOf(value) === Buffer.prototype);
        if (!validPrototype) {
          throw new TypeError(
            'RuleReplay protocol values support only Uint8Array and Buffer byte views.',
          );
        }
        return tagged('bytes', bytesToBase64(value));
      }
      if (ArrayBuffer.isView(value)) {
        throw new TypeError(
          `RuleReplay protocol values do not support ${typeName(value)}.`,
        );
      }
      if (Array.isArray(value)) {
        if (Object.getPrototypeOf(value) !== Array.prototype) {
          throw new TypeError(
            'RuleReplay protocol values cannot contain Array subclasses.',
          );
        }
        const allowed = new Set(
          Array.from(
            { length: value.length },
            (_, index) => String(index),
          ),
        );
        for (const [key] of dataEntries(value)) {
          if (!allowed.has(key)) {
            throw new TypeError(
              `RuleReplay protocol arrays cannot contain enumerable property "${key}".`,
            );
          }
        }
        return Array.from(
          { length: value.length },
          (_, index) => {
            if (!Object.hasOwn(value, index)) {
              throw new TypeError(
                'RuleReplay protocol arrays cannot contain holes.',
              );
            }
            return visit(value[index], depth + 1);
          },
        );
      }

      const prototype = Object.getPrototypeOf(value);
      if (
        prototype !== Object.prototype &&
        prototype !== null
      ) {
        throw new TypeError(
          `RuleReplay protocol values do not support object type "${typeName(value)}".`,
        );
      }
      const entries = dataEntries(value).map(
        ([key, item]): [string, JsonValue] => [
          key,
          visit(item, depth + 1),
        ],
      );
      if (entries.some(([key]) => key === TAG)) {
        return tagged(
          'object',
          [...entries]
            .sort(([left], [right]) =>
              Buffer.compare(
                Buffer.from(left, 'utf8'),
                Buffer.from(right, 'utf8'),
              ),
            )
            .map(([key, item]) => [key, item]),
        );
      }
      return Object.fromEntries(entries) as {
        [key: string]: JsonValue;
      };
    } finally {
      ancestors.delete(value);
    }
  };

  return visit(root, 0);
};

const base64Bytes = (value: unknown): Uint8Array => {
  if (
    typeof value !== 'string' ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  ) {
    throw new SyntaxError(
      'Invalid RuleReplay protocol byte payload.',
    );
  }
  const bytes = Uint8Array.from(Buffer.from(value, 'base64'));
  if (Buffer.from(bytes).toString('base64') !== value) {
    throw new SyntaxError(
      'Invalid RuleReplay protocol byte payload.',
    );
  }
  return bytes;
};

const defineEntry = (
  output: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  if (Object.hasOwn(output, key)) {
    throw new SyntaxError(
      `Duplicate RuleReplay protocol object key "${key}".`,
    );
  }
  Object.defineProperty(output, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
};

/**
 * Revives a validated worker transport value. Unknown tags and malformed
 * payloads fail closed.
 */
export const decodeProtocolValue = (
  root: JsonValue,
): unknown => {
  const visit = (value: JsonValue, depth: number): unknown => {
    if (depth > MAX_DEPTH) {
      throw new SyntaxError(
        `RuleReplay protocol values cannot exceed ${String(MAX_DEPTH)} levels.`,
      );
    }
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'number'
    ) {
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) ||
          (Number.isInteger(value) &&
            !Number.isSafeInteger(value)))
      ) {
        throw new SyntaxError(
          'Invalid RuleReplay protocol number.',
        );
      }
      return value;
    }
    if (typeof value === 'string') {
      if (!isWellFormedUnicode(value)) {
        throw new SyntaxError(
          'Invalid RuleReplay protocol Unicode string.',
        );
      }
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(item => visit(item, depth + 1));
    }
    const keys = Object.keys(value);
    if (keys.includes(TAG)) {
      if (
        keys.length !== 1 ||
        !Array.isArray(value[TAG])
      ) {
        throw new SyntaxError(
          'RuleReplay protocol records must escape the reserved protocol field.',
        );
      }
      const payload = value[TAG];
      const type = payload[0];
      if (type === 'number') {
        if (
          payload.length !== 2 ||
          payload[1] !== '-0'
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol number tag.',
          );
        }
        return -0;
      }
      if (type === 'bigint') {
        const rendered = payload[1];
        if (
          payload.length !== 2 ||
          typeof rendered !== 'string' ||
          !/^-?(?:0|[1-9]\d*)$/.test(rendered) ||
          rendered === '-0'
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol BigInt tag.',
          );
        }
        return BigInt(rendered);
      }
      if (type === 'date') {
        const rendered = payload[1];
        if (
          payload.length !== 2 ||
          typeof rendered !== 'string' ||
          !CANONICAL_DATE.test(rendered)
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol date tag.',
          );
        }
        const output = new Date(rendered);
        if (
          Number.isNaN(output.getTime()) ||
          output.toISOString() !== rendered
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol date tag.',
          );
        }
        return output;
      }
      if (type === 'bytes') {
        if (payload.length !== 2) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol byte tag.',
          );
        }
        return base64Bytes(payload[1]);
      }
      if (type === 'object') {
        const entries = payload[1];
        if (
          payload.length !== 2 ||
          !Array.isArray(entries)
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay protocol object tag.',
          );
        }
        const output: Record<string, unknown> = {};
        for (const entry of entries) {
          if (
            !Array.isArray(entry) ||
            entry.length !== 2 ||
            typeof entry[0] !== 'string' ||
            entry[0].length === 0 ||
            !isWellFormedUnicode(entry[0])
          ) {
            throw new SyntaxError(
              'Invalid RuleReplay protocol object entry.',
            );
          }
          defineEntry(
            output,
            entry[0],
            visit(entry[1] as JsonValue, depth + 1),
          );
        }
        return output;
      }
      throw new SyntaxError(
        `Unknown RuleReplay protocol value tag "${String(type)}".`,
      );
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (
        key.length === 0 ||
        !isWellFormedUnicode(key)
      ) {
        throw new SyntaxError(
          'RuleReplay protocol records require non-empty string keys.',
        );
      }
      defineEntry(output, key, visit(item, depth + 1));
    }
    return output;
  };

  return visit(root, 0);
};
