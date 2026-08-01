import {
  arrayBufferViewTypeNamed,
  arrayBufferViewTypeOf,
  createRuntimeValueInspector,
} from './runtime-values.js';

const RULEREPLAY_TAG = '$rulereplay';
const HOLE = Symbol('rulereplay.array-hole');

interface EncodedRecord {
  [key: string]: EncodedValue;
}
type EncodedValue =
  | null
  | boolean
  | number
  | string
  | EncodedValue[]
  | EncodedRecord;

type TaggedValue = {
  [RULEREPLAY_TAG]: EncodedValue[];
};

const tagged = (
  type: string,
  ...payload: EncodedValue[]
): TaggedValue => ({
  [RULEREPLAY_TAG]: [type, ...payload],
});

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const isObject = (value: unknown): value is object =>
  value !== null && typeof value === 'object';

const {
  assertArray,
  assertArrayBufferView,
  assertEnumerableKeys,
  assertErrorPrototype,
  assertFixedArrayBuffer,
  assertPrototype,
  enumerableDataEntries,
  plainObjectKind,
} = createRuntimeValueInspector('serialize');

const errorEntries = (
  value: Error,
): Array<[string, unknown]> =>
  enumerableDataEntries(value, value.name || 'Error').filter(
    ([key]) =>
      key !== 'name' &&
      key !== 'message' &&
      key !== 'stack' &&
      key !== 'cause' &&
      key !== 'errors',
  );

const errorCause = (
  value: Error,
): {
  readonly present: boolean;
  readonly value: unknown;
} => ({
  present: Object.hasOwn(value, 'cause'),
  value: (value as Error & { cause?: unknown }).cause,
});

const aggregateErrors = (
  value: Error,
): readonly unknown[] | null =>
  value instanceof AggregateError
    ? [...value.errors]
    : null;

const createError = (
  name: string,
  message: string,
): Error => {
  switch (name) {
    case 'AggregateError':
      return new AggregateError([], message);
    case 'EvalError':
      return new EvalError(message);
    case 'RangeError':
      return new RangeError(message);
    case 'ReferenceError':
      return new ReferenceError(message);
    case 'SyntaxError':
      return new SyntaxError(message);
    case 'TypeError':
      return new TypeError(message);
    case 'URIError':
      return new URIError(message);
    default: {
      const output = new Error(message);
      Object.defineProperty(output, 'name', {
        configurable: true,
        writable: true,
        value: name,
      });
      return output;
    }
  }
};

const bytesFrom = (value: ArrayBufferView): Uint8Array =>
  new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

const base64From = (value: ArrayBuffer | ArrayBufferView): string => {
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : bytesFrom(value);
  return Buffer.from(bytes).toString('base64');
};

/**
 * Creates an insertion-order-independent key for Map and Set members.
 *
 * This is deliberately separate from reference allocation: ordering must be
 * decided before the durable graph identifiers are assigned.
 */
const orderingKey = (
  value: unknown,
  ancestors = new WeakSet<object>(),
  counts?: WeakMap<object, number>,
  labels?: WeakMap<object, string>,
): string => {
  if (value === undefined) return '["undefined"]';
  if (value === null) return '["null"]';
  if (typeof value === 'string') {
    return `["string",${JSON.stringify(value)}]`;
  }
  if (typeof value === 'boolean') {
    return `["boolean",${String(value)}]`;
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '["number","NaN"]';
    if (value === Infinity) return '["number","Infinity"]';
    if (value === -Infinity) return '["number","-Infinity"]';
    if (Object.is(value, -0)) return '["number","-0"]';
    return `["number",${String(value)}]`;
  }
  if (typeof value === 'bigint') {
    return `["bigint",${JSON.stringify(String(value))}]`;
  }
  if (typeof value === 'function') {
    throw new TypeError(
      'RuleReplay cannot serialize callable values.',
    );
  }
  if (typeof value === 'symbol') {
    const globalKey = Symbol.keyFor(value);
    if (globalKey === undefined) {
      throw new TypeError(
        'RuleReplay cannot serialize local Symbol values.',
      );
    }
    return `["symbol","global",${JSON.stringify(globalKey)}]`;
  }
  if (!isObject(value)) return '["unknown"]';
  if (ancestors.has(value)) {
    const label = labels?.get(value);
    return label === undefined
      ? '["reference"]'
      : `["reference",${JSON.stringify(label)}]`;
  }

  ancestors.add(value);
  const ordered = (representation: string): string => {
    const count = counts?.get(value) ?? 1;
    const label = labels?.get(value);
    const labeled =
      label === undefined
        ? representation
        : `["path",${JSON.stringify(label)},${representation}]`;
    return count > 1
      ? `["shared",${String(count)},${labeled}]`
      : labeled;
  };
  try {
    if (value instanceof Error) {
      const cause = errorCause(value);
      const errors = aggregateErrors(value);
      const entries = errorEntries(value)
        .sort(([left], [right]) => compareText(left, right))
        .map(([key, item]) => [
          key,
          orderingKey(
            item,
            ancestors,
            counts,
            labels,
          ),
        ]);
      return ordered(
        `["error",${JSON.stringify(value.name)},${JSON.stringify(
          value.message,
        )},${JSON.stringify(value.stack ?? null)},${String(
          cause.present,
        )},${
          cause.present
            ? orderingKey(
                cause.value,
                ancestors,
                counts,
                labels,
              )
            : 'null'
        },${
          errors === null
            ? 'null'
            : JSON.stringify(
                errors.map(item =>
                  orderingKey(
                    item,
                    ancestors,
                    counts,
                    labels,
                  ),
                ),
              )
        },${JSON.stringify(entries)}]`,
      );
    }
    if (value instanceof Date) {
      assertEnumerableKeys(value, 'Date');
      const time = value.getTime();
      return ordered(
        `["date",${Number.isNaN(time) ? 'null' : JSON.stringify(value.toISOString())}]`,
      );
    }
    if (value instanceof RegExp) {
      assertEnumerableKeys(value, 'RegExp');
      return ordered(
        `["regexp",${JSON.stringify(value.source)},${JSON.stringify(value.flags)},${value.lastIndex}]`,
      );
    }
    if (value instanceof ArrayBuffer) {
      assertEnumerableKeys(value, 'ArrayBuffer');
      return ordered(
        `["arraybuffer",${JSON.stringify(base64From(value))}]`,
      );
    }
    if (ArrayBuffer.isView(value)) {
      const viewType = assertArrayBufferView(value);
      return ordered(
        `["typed-array",${JSON.stringify(viewType.name)},${orderingKey(
          value.buffer,
          ancestors,
          counts,
          labels,
        )},${String(value.byteOffset)},${String(value.byteLength)}]`,
      );
    }
    if (value instanceof Map) {
      const entries = [...value.entries()]
        .map(([key, item]) => [
          orderingKey(
            key,
            ancestors,
            counts,
            labels,
          ),
          orderingKey(
            item,
            ancestors,
            counts,
            labels,
          ),
        ])
        .sort((left, right) =>
          compareText(
            `${left[0]}\u0000${left[1]}`,
            `${right[0]}\u0000${right[1]}`,
          ),
        );
      assertEnumerableKeys(value, 'Map');
      return ordered(`["map",${JSON.stringify(entries)}]`);
    }
    if (value instanceof Set) {
      const entries = [...value]
        .map(item =>
          orderingKey(
            item,
            ancestors,
            counts,
            labels,
          ),
        )
        .sort(compareText);
      assertEnumerableKeys(value, 'Set');
      return ordered(`["set",${JSON.stringify(entries)}]`);
    }
    if (Array.isArray(value)) {
      assertArray(value);
      const entries = Array.from(
        { length: value.length },
        (_, index) =>
          Object.hasOwn(value, index)
            ? orderingKey(
              value[index],
              ancestors,
              counts,
              labels,
            )
            : '["hole"]',
      );
      return ordered(`["array",${JSON.stringify(entries)}]`);
    }

    const entries = enumerableDataEntries(value, 'plain object')
      .sort(([left], [right]) => compareText(left, right))
      .map(([key, item]) => [
        key,
        orderingKey(
          item,
          ancestors,
          counts,
          labels,
        ),
      ]);
    const prototype = plainObjectKind(value);
    return ordered(
      `["${prototype}",${JSON.stringify(entries)}]`,
    );
  } finally {
    ancestors.delete(value);
  }
};

const referenceCounts = (root: unknown): WeakMap<object, number> => {
  const counts = new WeakMap<object, number>();
  const expanded = new WeakSet<object>();

  const visit = (value: unknown): void => {
    if (typeof value === 'function') {
      throw new TypeError(
        'RuleReplay cannot serialize callable values.',
      );
    }
    if (
      typeof value === 'symbol' &&
      Symbol.keyFor(value) === undefined
    ) {
      throw new TypeError(
        'RuleReplay cannot serialize local Symbol values.',
      );
    }
    if (!isObject(value)) return;
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (expanded.has(value)) return;
    expanded.add(value);

    if (value instanceof Error) {
      assertErrorPrototype(value);
      const cause = errorCause(value);
      if (cause.present) visit(cause.value);
      const errors = aggregateErrors(value);
      if (errors) {
        for (const item of errors) visit(item);
      }
      for (const [, item] of errorEntries(value)) visit(item);
      return;
    }
    if (value instanceof Date) {
      assertPrototype(value, Date.prototype, 'Date');
      assertEnumerableKeys(value, 'Date');
      return;
    }
    if (value instanceof RegExp) {
      assertPrototype(value, RegExp.prototype, 'RegExp');
      assertEnumerableKeys(value, 'RegExp');
      return;
    }
    if (value instanceof ArrayBuffer) {
      assertPrototype(
        value,
        ArrayBuffer.prototype,
        'ArrayBuffer',
      );
      assertFixedArrayBuffer(value);
      assertEnumerableKeys(value, 'ArrayBuffer');
      return;
    }
    if (ArrayBuffer.isView(value)) {
      assertArrayBufferView(value);
      visit(value.buffer);
      return;
    }
    if (value instanceof Map) {
      assertPrototype(value, Map.prototype, 'Map');
      assertEnumerableKeys(value, 'Map');
      for (const [key, item] of value) {
        visit(key);
        visit(item);
      }
      return;
    }
    if (value instanceof Set) {
      assertPrototype(value, Set.prototype, 'Set');
      assertEnumerableKeys(value, 'Set');
      for (const item of value) visit(item);
      return;
    }
    if (Array.isArray(value)) {
      assertArray(value);
      for (let index = 0; index < value.length; index += 1) {
        if (Object.hasOwn(value, index)) visit(value[index]);
      }
      return;
    }
    plainObjectKind(value);
    for (const [, item] of enumerableDataEntries(
      value,
      'plain object',
    )) {
      visit(item);
    }
  };

  visit(root);
  return counts;
};

const canonicalOrderingLabels = (
  root: unknown,
): WeakMap<object, string> => {
  const labels = new WeakMap<object, string>();
  const processed = new WeakMap<object, string>();
  const pending: Array<{
    readonly value: object;
    readonly path: string;
  }> = [];

  const record = (value: unknown, path: string): void => {
    if (!isObject(value)) return;
    const current = labels.get(value);
    if (current !== undefined && compareText(current, path) <= 0) {
      return;
    }
    labels.set(value, path);
    pending.push({ value, path });
  };

  record(root, '$');
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const current = pending[cursor]!;
    if (
      labels.get(current.value) !== current.path ||
      processed.get(current.value) === current.path
    ) {
      continue;
    }
    processed.set(current.value, current.path);
    const value = current.value;

    if (value instanceof Error) {
      const cause = errorCause(value);
      if (cause.present) {
        record(cause.value, `${current.path}.cause`);
      }
      const errors = aggregateErrors(value);
      errors?.forEach((item, index) => {
        record(item, `${current.path}.errors[${String(index)}]`);
      });
      for (const [key, item] of errorEntries(value).sort(
        ([left], [right]) => compareText(left, right),
      )) {
        record(
          item,
          `${current.path}.${JSON.stringify(key)}`,
        );
      }
      continue;
    }
    if (ArrayBuffer.isView(value)) {
      record(value.buffer, `${current.path}.$buffer`);
      continue;
    }
    if (
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof ArrayBuffer ||
      value instanceof Map ||
      value instanceof Set
    ) {
      continue;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (Object.hasOwn(value, index)) {
          record(value[index], `${current.path}[${String(index)}]`);
        }
      }
      continue;
    }
    for (const [key, item] of enumerableDataEntries(
      value,
      'plain object',
    ).sort(([left], [right]) => compareText(left, right))) {
      record(
        item,
        `${current.path}.${JSON.stringify(key)}`,
      );
    }
  }

  return labels;
};

const encode = (root: unknown): EncodedValue => {
  const counts = referenceCounts(root);
  const labels = canonicalOrderingLabels(root);
  const identifiers = new WeakMap<object, string>();
  let nextIdentifier = 1;

  const identity = (
    value: object,
  ): { id: string | null; reference?: TaggedValue } => {
    if ((counts.get(value) ?? 0) < 2) return { id: null };
    const known = identifiers.get(value);
    if (known !== undefined) {
      return { id: known, reference: tagged('reference', known) };
    }
    const id = String(nextIdentifier);
    nextIdentifier += 1;
    identifiers.set(value, id);
    return { id };
  };

  const visit = (value: unknown): EncodedValue => {
    if (value === undefined) return tagged('undefined');
    if (value === null) return null;
    if (typeof value === 'string' || typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      if (Number.isNaN(value)) return tagged('number', 'NaN');
      if (value === Infinity) return tagged('number', 'Infinity');
      if (value === -Infinity) {
        return tagged('number', '-Infinity');
      }
      if (Object.is(value, -0)) return tagged('number', '-0');
      return value;
    }
    if (typeof value === 'bigint') {
      return tagged('bigint', String(value));
    }
    if (typeof value === 'function') {
      throw new TypeError(
        'RuleReplay cannot serialize callable values.',
      );
    }
    if (typeof value === 'symbol') {
      const globalKey = Symbol.keyFor(value);
      if (globalKey === undefined) {
        throw new TypeError(
          'RuleReplay cannot serialize local Symbol values.',
        );
      }
      return tagged('symbol', 'global', globalKey);
    }
    if (!isObject(value)) {
      throw new TypeError(
        `RuleReplay cannot serialize a value of type ${typeof value}.`,
      );
    }

    const identified = identity(value);
    if (identified.reference) return identified.reference;
    const id = identified.id;

    if (value instanceof Error) {
      const cause = errorCause(value);
      const errors = aggregateErrors(value);
      return tagged(
        'error',
        id,
        value.name,
        value.message,
        value.stack ?? null,
        cause.present,
        cause.present
          ? visit(cause.value)
          : null,
        errors === null
          ? null
          : errors.map(item =>
              visit(item),
            ),
        errorEntries(value)
          .sort(([left], [right]) =>
            compareText(left, right),
          )
          .map(([key, item]) => [
            key,
            visit(item),
          ]),
      );
    }
    if (value instanceof Date) {
      const time = value.getTime();
      return tagged(
        'date',
        id,
        Number.isNaN(time) ? null : value.toISOString(),
      );
    }
    if (value instanceof RegExp) {
      return tagged(
        'regexp',
        id,
        value.source,
        value.flags,
        value.lastIndex,
      );
    }
    if (value instanceof ArrayBuffer) {
      return tagged('arraybuffer', id, base64From(value));
    }
    if (ArrayBuffer.isView(value)) {
      const viewType = arrayBufferViewTypeOf(value);
      if (viewType === undefined) {
        throw new TypeError(
          'RuleReplay encountered an unvalidated typed array.',
        );
      }
      return tagged(
        'typed-array',
        id,
        viewType.name,
        visit(value.buffer),
        value.byteOffset,
        value.byteLength,
      );
    }
    if (value instanceof Map) {
      const entries = [...value.entries()]
        .map(([key, item]) => ({
          key,
          item,
          order: `${orderingKey(
            key,
            new WeakSet(),
            counts,
            labels,
          )}\u0000${orderingKey(
            item,
            new WeakSet(),
            counts,
            labels,
          )}`,
        }))
        .sort((left, right) =>
          compareText(left.order, right.order),
        )
        .map(({ key, item }) => [visit(key), visit(item)]);
      return tagged('map', id, entries);
    }
    if (value instanceof Set) {
      const entries = [...value]
        .map(item => ({
          item,
          order: orderingKey(
            item,
            new WeakSet(),
            counts,
            labels,
          ),
        }))
        .sort((left, right) =>
          compareText(left.order, right.order),
        )
        .map(({ item }) => visit(item));
      return tagged('set', id, entries);
    }
    if (Array.isArray(value)) {
      const entries = Array.from(
        { length: value.length },
        (_, index) =>
          Object.hasOwn(value, index)
            ? visit(value[index])
            : tagged('hole'),
      );
      return id === null
        ? entries
        : tagged('array', id, entries);
    }

    const prototype = plainObjectKind(value);
    const entries = enumerableDataEntries(
      value,
      'plain object',
    ).sort(([left], [right]) => compareText(left, right));
    const record = value as Record<string, unknown>;
    if (
      id !== null ||
      prototype === 'null' ||
      Object.hasOwn(record, RULEREPLAY_TAG)
    ) {
      return tagged(
        'object',
        id,
        prototype,
        entries.map(([key, item]) => [key, visit(item)]),
      );
    }
    return Object.fromEntries(
      entries.map(([key, item]) => [key, visit(item)]),
    ) as EncodedRecord;
  };

  return visit(root);
};

const tupleAt = (
  value: unknown,
  type: string,
  length: number,
): unknown[] => {
  if (!Array.isArray(value) || value.length !== length) {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} payload in canonical JSON.`,
    );
  }
  return value;
};

const stringAt = (
  values: readonly unknown[],
  index: number,
  type: string,
): string => {
  const value = values[index];
  if (typeof value !== 'string') {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} payload in canonical JSON.`,
    );
  }
  return value;
};

const nullableIdentifierAt = (
  values: readonly unknown[],
  index: number,
  type: string,
): string | null => {
  const value = values[index];
  if (value !== null && typeof value !== 'string') {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} identity in canonical JSON.`,
    );
  }
  if (typeof value === 'string' && !/^[1-9]\d*$/.test(value)) {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} identity in canonical JSON.`,
    );
  }
  return value;
};

const bytesFromBase64 = (
  encoded: string,
  type: string,
): Uint8Array => {
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      encoded,
    )
  ) {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} base64 payload in canonical JSON.`,
    );
  }
  const bytes = Uint8Array.from(Buffer.from(encoded, 'base64'));
  if (Buffer.from(bytes).toString('base64') !== encoded) {
    throw new SyntaxError(
      `Invalid RuleReplay ${type} base64 payload in canonical JSON.`,
    );
  }
  return bytes;
};

const arrayBufferFromBytes = (
  bytes: Uint8Array,
): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
};

const typedArrayFromBytes = (
  name: string,
  encoded: string,
): ArrayBufferView => {
  const bytes = bytesFromBase64(encoded, 'typed-array');
  const buffer = arrayBufferFromBytes(bytes);
  const viewType = arrayBufferViewTypeNamed(name);
  if (viewType === undefined) {
    throw new SyntaxError(
      `Unsupported RuleReplay typed array "${name}" in canonical JSON.`,
    );
  }
  if (
    viewType.bytesPerElement !== null &&
    buffer.byteLength % viewType.bytesPerElement !== 0
  ) {
    throw new SyntaxError(
      `Invalid byte length for RuleReplay typed array "${name}".`,
    );
  }
  try {
    return viewType.create(buffer, 0, buffer.byteLength);
  } catch (error) {
    throw new SyntaxError(
      `Invalid byte length for RuleReplay typed array "${name}".`,
      { cause: error },
    );
  }
};

const typedArrayFromBuffer = (
  name: string,
  buffer: ArrayBuffer,
  byteOffset: number,
  byteLength: number,
): ArrayBufferView => {
  if (
    !Number.isSafeInteger(byteOffset) ||
    byteOffset < 0 ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    byteOffset + byteLength > buffer.byteLength
  ) {
    throw new SyntaxError(
      'Invalid RuleReplay typed-array view bounds in canonical JSON.',
    );
  }
  try {
    const viewType = arrayBufferViewTypeNamed(name);
    if (viewType === undefined) {
      throw new SyntaxError(
        `Unsupported RuleReplay typed array "${name}" in canonical JSON.`,
      );
    }
    if (
      viewType.bytesPerElement !== null &&
      byteLength % viewType.bytesPerElement !== 0
    ) {
      throw new SyntaxError(
        `Invalid byte length for RuleReplay typed array "${name}".`,
      );
    }
    return viewType.create(
      buffer,
      byteOffset,
      byteLength,
    );
  } catch (error) {
    if (error instanceof SyntaxError) throw error;
    throw new SyntaxError(
      `Invalid RuleReplay typed array "${name}" view in canonical JSON.`,
      { cause: error },
    );
  }
};

const decode = (root: unknown): unknown => {
  const references = new Map<string, unknown>();

  const register = (
    id: string | null,
    value: unknown,
  ): void => {
    if (id === null) return;
    if (references.has(id)) {
      throw new SyntaxError(
        `Duplicate RuleReplay reference "${id}" in canonical JSON.`,
      );
    }
    references.set(id, value);
  };

  const visitArray = (items: readonly unknown[]): unknown[] => {
    const output: unknown[] = new Array(items.length);
    items.forEach((item, index) => {
      const decoded = visit(item);
      if (decoded !== HOLE) output[index] = decoded;
    });
    return output;
  };

  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return visitArray(value);
    if (!isObject(value)) return value;

    const record = value as Record<string, unknown>;
    if (!Object.hasOwn(record, RULEREPLAY_TAG)) {
      return Object.fromEntries(
        Object.entries(record).map(([key, item]) => [
          key,
          visit(item),
        ]),
      );
    }
    if (Object.keys(record).length !== 1) {
      throw new SyntaxError(
        'Invalid RuleReplay tagged value in canonical JSON.',
      );
    }

    const payload = record[RULEREPLAY_TAG];
    if (!Array.isArray(payload) || typeof payload[0] !== 'string') {
      throw new SyntaxError(
        'Invalid RuleReplay tag payload in canonical JSON.',
      );
    }
    const type = payload[0];
    switch (type) {
      case 'undefined':
        tupleAt(payload, type, 1);
        return undefined;
      case 'hole':
        tupleAt(payload, type, 1);
        return HOLE;
      case 'number': {
        tupleAt(payload, type, 2);
        const name = stringAt(payload, 1, type);
        if (name === 'NaN') return Number.NaN;
        if (name === 'Infinity') return Infinity;
        if (name === '-Infinity') return -Infinity;
        if (name === '-0') return -0;
        throw new SyntaxError(
          `Unsupported RuleReplay number "${name}" in canonical JSON.`,
        );
      }
      case 'bigint':
        tupleAt(payload, type, 2);
        try {
          return BigInt(stringAt(payload, 1, type));
        } catch (error) {
          throw new SyntaxError(
            'Invalid RuleReplay bigint payload in canonical JSON.',
            { cause: error },
          );
        }
      case 'function':
        tupleAt(payload, type, 2);
        return stringAt(payload, 1, type);
      case 'symbol': {
        tupleAt(payload, type, 3);
        const scope = stringAt(payload, 1, type);
        const description = stringAt(payload, 2, type);
        if (scope === 'global') return Symbol.for(description);
        if (scope === 'local') return Symbol(description);
        throw new SyntaxError(
          `Unsupported RuleReplay symbol scope "${scope}" in canonical JSON.`,
        );
      }
      case 'reference': {
        tupleAt(payload, type, 2);
        const id = stringAt(payload, 1, type);
        if (!references.has(id)) {
          throw new SyntaxError(
            `Unknown RuleReplay reference "${id}" in canonical JSON.`,
          );
        }
        return references.get(id);
      }
      case 'error': {
        tupleAt(payload, type, 9);
        const id = nullableIdentifierAt(payload, 1, type);
        const name = stringAt(payload, 2, type);
        const message = stringAt(payload, 3, type);
        const stack = payload[4];
        const hasCause = payload[5];
        const encodedErrors = payload[7];
        const encodedEntries = payload[8];
        if (
          (stack !== null && typeof stack !== 'string') ||
          typeof hasCause !== 'boolean' ||
          (encodedErrors !== null &&
            !Array.isArray(encodedErrors)) ||
          !Array.isArray(encodedEntries) ||
          (name === 'AggregateError') !==
            (encodedErrors !== null)
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay error payload in canonical JSON.',
          );
        }
        const output = createError(name, message);
        register(id, output);
        if (stack === null) {
          delete output.stack;
        } else {
          Object.defineProperty(output, 'stack', {
            configurable: true,
            writable: true,
            value: stack,
          });
        }
        if (hasCause) {
          Object.defineProperty(output, 'cause', {
            configurable: true,
            writable: true,
            value: visit(payload[6]),
          });
        } else if (payload[6] !== null) {
          throw new SyntaxError(
            'Invalid RuleReplay error cause in canonical JSON.',
          );
        }
        if (encodedErrors !== null) {
          Object.defineProperty(output, 'errors', {
            configurable: true,
            writable: true,
            value: (encodedErrors as unknown[]).map(
              (item: unknown) => visit(item),
            ),
          });
        }
        const reserved = new Set([
          'name',
          'message',
          'stack',
          'cause',
          'errors',
        ]);
        for (const entry of encodedEntries) {
          const pair = tupleAt(entry, 'error entry', 2);
          const key = stringAt(pair, 0, 'error entry');
          if (
            reserved.has(key) ||
            Object.hasOwn(output, key)
          ) {
            throw new SyntaxError(
              `Duplicate RuleReplay error key "${key}" in canonical JSON.`,
            );
          }
          Object.defineProperty(output, key, {
            configurable: true,
            enumerable: true,
            writable: true,
            value: visit(pair[1]),
          });
        }
        return output;
      }
      case 'date': {
        tupleAt(payload, type, 3);
        const id = nullableIdentifierAt(payload, 1, type);
        const encoded = payload[2];
        if (encoded !== null && typeof encoded !== 'string') {
          throw new SyntaxError(
            'Invalid RuleReplay date payload in canonical JSON.',
          );
        }
        const date = new Date(encoded ?? Number.NaN);
        if (
          encoded !== null &&
          (Number.isNaN(date.getTime()) ||
            date.toISOString() !== encoded)
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay date payload in canonical JSON.',
          );
        }
        register(id, date);
        return date;
      }
      case 'regexp': {
        tupleAt(payload, type, 5);
        const id = nullableIdentifierAt(payload, 1, type);
        const source = stringAt(payload, 2, type);
        const flags = stringAt(payload, 3, type);
        const lastIndex = payload[4];
        if (
          typeof lastIndex !== 'number' ||
          !Number.isInteger(lastIndex) ||
          lastIndex < 0
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay regexp lastIndex in canonical JSON.',
          );
        }
        let regexp: RegExp;
        try {
          regexp = new RegExp(source, flags);
        } catch (error) {
          throw new SyntaxError(
            'Invalid RuleReplay regexp payload in canonical JSON.',
            { cause: error },
          );
        }
        regexp.lastIndex = lastIndex;
        register(id, regexp);
        return regexp;
      }
      case 'arraybuffer': {
        tupleAt(payload, type, 3);
        const id = nullableIdentifierAt(payload, 1, type);
        const bytes = bytesFromBase64(
          stringAt(payload, 2, type),
          type,
        );
        const buffer = arrayBufferFromBytes(bytes);
        register(id, buffer);
        return buffer;
      }
      case 'typed-array': {
        if (payload.length === 4) {
          const id = nullableIdentifierAt(payload, 1, type);
          const view = typedArrayFromBytes(
            stringAt(payload, 2, type),
            stringAt(payload, 3, type),
          );
          register(id, view);
          return view;
        }
        tupleAt(payload, type, 6);
        const id = nullableIdentifierAt(payload, 1, type);
        const name = stringAt(payload, 2, type);
        const buffer = visit(payload[3]);
        if (!(buffer instanceof ArrayBuffer)) {
          throw new SyntaxError(
            'Invalid RuleReplay typed-array backing buffer in canonical JSON.',
          );
        }
        const view = typedArrayFromBuffer(
          name,
          buffer,
          payload[4] as number,
          payload[5] as number,
        );
        register(id, view);
        return view;
      }
      case 'array': {
        tupleAt(payload, type, 3);
        const id = nullableIdentifierAt(payload, 1, type);
        if (!Array.isArray(payload[2])) {
          throw new SyntaxError(
            'Invalid RuleReplay array payload in canonical JSON.',
          );
        }
        const output: unknown[] = new Array(payload[2].length);
        register(id, output);
        payload[2].forEach((item, index) => {
          const decoded = visit(item);
          if (decoded !== HOLE) output[index] = decoded;
        });
        return output;
      }
      case 'map': {
        tupleAt(payload, type, 3);
        const id = nullableIdentifierAt(payload, 1, type);
        if (!Array.isArray(payload[2])) {
          throw new SyntaxError(
            'Invalid RuleReplay map payload in canonical JSON.',
          );
        }
        const output = new Map<unknown, unknown>();
        register(id, output);
        for (const entry of payload[2]) {
          const pair = tupleAt(entry, 'map entry', 2);
          const key = visit(pair[0]);
          if (output.has(key)) {
            throw new SyntaxError(
              'Duplicate RuleReplay map key in canonical JSON.',
            );
          }
          output.set(key, visit(pair[1]));
        }
        return output;
      }
      case 'set': {
        tupleAt(payload, type, 3);
        const id = nullableIdentifierAt(payload, 1, type);
        if (!Array.isArray(payload[2])) {
          throw new SyntaxError(
            'Invalid RuleReplay set payload in canonical JSON.',
          );
        }
        const output = new Set<unknown>();
        register(id, output);
        for (const item of payload[2]) {
          const decoded = visit(item);
          if (output.has(decoded)) {
            throw new SyntaxError(
              'Duplicate RuleReplay set member in canonical JSON.',
            );
          }
          output.add(decoded);
        }
        return output;
      }
      case 'object': {
        tupleAt(payload, type, 4);
        const id = nullableIdentifierAt(payload, 1, type);
        const prototype = stringAt(payload, 2, type);
        if (
          (prototype !== 'object' && prototype !== 'null') ||
          !Array.isArray(payload[3])
        ) {
          throw new SyntaxError(
            'Invalid RuleReplay object payload in canonical JSON.',
          );
        }
        const output: Record<string, unknown> =
          prototype === 'null' ? Object.create(null) : {};
        register(id, output);
        for (const entry of payload[3]) {
          const pair = tupleAt(entry, 'object entry', 2);
          const key = stringAt(pair, 0, 'object entry');
          if (Object.hasOwn(output, key)) {
            throw new SyntaxError(
              `Duplicate RuleReplay object key "${key}" in canonical JSON.`,
            );
          }
          Object.defineProperty(output, key, {
            configurable: true,
            enumerable: true,
            writable: true,
            value: visit(pair[1]),
          });
        }
        return output;
      }
      default:
        throw new SyntaxError(
          `Unsupported RuleReplay tag "${type}" in canonical JSON.`,
        );
    }
  };

  const output = visit(root);
  if (output === HOLE) {
    throw new SyntaxError(
      'A RuleReplay array hole cannot be the root canonical value.',
    );
  }
  return output;
};

export const stableStringify = (
  value: unknown,
  space?: number,
): string => JSON.stringify(encode(value), null, space);

/**
 * Parses output from stableStringify and revives RuleReplay's supported typed
 * values. Plain JSON, including every legacy receipt, remains valid input.
 */
export const stableParse = <T = unknown>(value: string): T =>
  decode(JSON.parse(value) as unknown) as T;
