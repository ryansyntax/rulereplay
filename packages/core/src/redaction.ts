import { splitPath } from './path.js';
import {
  createRuntimeValueInspector,
} from './runtime-values.js';

export const REDACTED = '[REDACTED]';

const MINIMUM_SCRUB_LENGTH = 8;

const {
  assertArray,
  assertArrayBufferView,
  assertEnumerableKeys,
  assertErrorPrototype,
  assertFixedArrayBuffer,
  assertPrototype,
  enumerableDataEntries,
  plainObjectKind,
} = createRuntimeValueInspector('redact');

const matchesGlob = (
  pattern: readonly string[],
  path: readonly string[],
  patternIndex = 0,
  pathIndex = 0,
): boolean => {
  if (patternIndex === pattern.length) {
    return pathIndex === path.length;
  }
  const part = pattern[patternIndex];
  if (part === undefined) return false;
  if (part === '**') {
    if (patternIndex === pattern.length - 1) return true;
    for (let index = pathIndex; index <= path.length; index += 1) {
      if (matchesGlob(pattern, path, patternIndex + 1, index)) {
        return true;
      }
    }
    return false;
  }
  if (pathIndex >= path.length) return false;
  if (
    part !== '*' &&
    part.toLowerCase() !== path[pathIndex]?.toLowerCase()
  ) {
    return false;
  }
  return matchesGlob(
    pattern,
    path,
    patternIndex + 1,
    pathIndex + 1,
  );
};

export const pathIsSensitive = (
  path: readonly string[],
  patterns: readonly string[],
): boolean =>
  patterns.some(pattern =>
    matchesGlob(splitPath(pattern), path),
  );

const addSensitiveScalar = (
  value: unknown,
  values: Set<string>,
): void => {
  let rendered: string | undefined;
  if (typeof value === 'string') rendered = value;
  if (typeof value === 'number') rendered = String(value);
  if (typeof value === 'bigint') rendered = String(value);
  if (typeof value === 'function') rendered = String(value);
  if (typeof value === 'symbol') {
    rendered = value.description;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    rendered = value.toISOString();
  }
  if (value instanceof RegExp) rendered = value.source;
  if (
    rendered === undefined ||
    rendered === REDACTED ||
    rendered.length < MINIMUM_SCRUB_LENGTH
  ) {
    return;
  }

  values.add(rendered);
  const bearer = /^Bearer\s+(.+)$/i.exec(rendered);
  const credential = bearer?.[1];
  if (
    credential !== undefined &&
    credential.length >= MINIMUM_SCRUB_LENGTH
  ) {
    values.add(credential);
  }
};

const childrenOf = (
  value: object,
): Iterable<unknown> => {
  if (value instanceof Error) {
    assertErrorPrototype(value);
    return [
      value.name,
      value.message,
      value.stack,
      ...(Object.hasOwn(value, 'cause')
        ? [
            (
              value as Error & {
                cause?: unknown;
              }
            ).cause,
          ]
        : []),
      ...(value instanceof AggregateError
        ? [...value.errors]
        : []),
      ...enumerableDataEntries(value, value.name || 'Error').map(
        ([, item]) => item,
      ),
    ];
  }
  if (value instanceof Date) {
    assertPrototype(value, Date.prototype, 'Date');
    assertEnumerableKeys(value, 'Date');
    return [];
  }
  if (value instanceof RegExp) {
    assertPrototype(value, RegExp.prototype, 'RegExp');
    assertEnumerableKeys(value, 'RegExp');
    return [];
  }
  if (value instanceof ArrayBuffer) {
    assertPrototype(value, ArrayBuffer.prototype, 'ArrayBuffer');
    assertFixedArrayBuffer(value);
    assertEnumerableKeys(value, 'ArrayBuffer');
    return [];
  }
  if (ArrayBuffer.isView(value)) {
    assertArrayBufferView(value);
    return [];
  }
  if (value instanceof Map) {
    assertPrototype(value, Map.prototype, 'Map');
    assertEnumerableKeys(value, 'Map');
    return [...value.entries()].flatMap(([key, item]) => [
      key,
      item,
    ]);
  }
  if (value instanceof Set) {
    assertPrototype(value, Set.prototype, 'Set');
    assertEnumerableKeys(value, 'Set');
    return value.values();
  }
  if (Array.isArray(value)) {
    assertArray(value);
    return value.values();
  }
  plainObjectKind(value);
  return enumerableDataEntries(value, 'object').map(
    ([, item]) => item,
  );
};

const sensitiveValues = (
  root: unknown,
  patterns: readonly string[],
): readonly string[] => {
  const values = new Set<string>();
  const visitedSensitive = new WeakSet<object>();
  const ancestors = new WeakSet<object>();

  const collectSubtree = (value: unknown): void => {
    addSensitiveScalar(value, values);
    if (
      value === null ||
      typeof value !== 'object' ||
      visitedSensitive.has(value)
    ) {
      return;
    }
    visitedSensitive.add(value);
    for (const child of childrenOf(value)) {
      collectSubtree(child);
    }
  };

  const visit = (
    value: unknown,
    path: readonly string[],
  ): void => {
    if (pathIsSensitive(path, patterns)) {
      collectSubtree(value);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (ancestors.has(value)) return;

    if (
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    ) {
      childrenOf(value);
      return;
    }
    ancestors.add(value);
    try {
      if (value instanceof Error) {
        assertErrorPrototype(value);
        visit(value.name, [...path, 'name']);
        visit(value.message, [...path, 'message']);
        if (value.stack !== undefined) {
          visit(value.stack, [...path, 'stack']);
        }
        if (Object.hasOwn(value, 'cause')) {
          visit(
            (
              value as Error & {
                cause?: unknown;
              }
            ).cause,
            [...path, 'cause'],
          );
        }
        if (value instanceof AggregateError) {
          [...value.errors].forEach((child, index) => {
            visit(child, [
              ...path,
              'errors',
              String(index),
            ]);
          });
        }
        for (const [key, child] of enumerableDataEntries(
          value,
          value.name || 'Error',
        )) {
          visit(child, [...path, key]);
        }
        return;
      }
      if (value instanceof Map) {
        assertPrototype(value, Map.prototype, 'Map');
        assertEnumerableKeys(value, 'Map');
        for (const [key, child] of value) {
          visit(child, [...path, String(key)]);
        }
        return;
      }
      if (value instanceof Set) {
        assertPrototype(value, Set.prototype, 'Set');
        assertEnumerableKeys(value, 'Set');
        let index = 0;
        for (const child of value) {
          visit(child, [...path, String(index)]);
          index += 1;
        }
        return;
      }
      if (Array.isArray(value)) {
        assertArray(value);
        value.forEach((child, index) => {
          visit(child, [...path, String(index)]);
        });
        return;
      }
      plainObjectKind(value);
      for (const [key, child] of enumerableDataEntries(
        value,
        'object',
      )) {
        visit(child, [...path, key]);
      }
    } finally {
      ancestors.delete(value);
    }
  };

  visit(root, []);
  return [...values].sort(
    (left, right) =>
      right.length - left.length ||
      (left < right ? -1 : left > right ? 1 : 0),
  );
};

const scrub = (
  value: string,
  secrets: readonly string[],
): string => {
  let output = value;
  for (const secret of secrets) {
    output = output.replaceAll(secret, REDACTED);
  }
  return output;
};

const createErrorCopy = (
  value: Error,
  message: string,
): Error => {
  if (value instanceof AggregateError) {
    return new AggregateError([], message);
  }
  if (value instanceof EvalError) return new EvalError(message);
  if (value instanceof RangeError) return new RangeError(message);
  if (value instanceof ReferenceError) {
    return new ReferenceError(message);
  }
  if (value instanceof SyntaxError) return new SyntaxError(message);
  if (value instanceof TypeError) return new TypeError(message);
  if (value instanceof URIError) return new URIError(message);
  return new Error(message);
};

const scalarMatches = (
  value: number | bigint | Date,
  secrets: readonly string[],
): boolean => {
  const rendered =
    value instanceof Date
      ? Number.isNaN(value.getTime())
        ? undefined
        : value.toISOString()
      : String(value);
  return rendered !== undefined && secrets.includes(rendered);
};

const uniqueKey = (
  output: object,
  candidate: string,
): string => {
  if (!Object.hasOwn(output, candidate)) return candidate;
  let suffix = 2;
  while (Object.hasOwn(output, `${candidate}#${suffix}`)) {
    suffix += 1;
  }
  return `${candidate}#${suffix}`;
};

const uniqueCollectionValue = (
  collection: Map<unknown, unknown> | Set<unknown>,
  candidate: unknown,
): unknown => {
  if (!collection.has(candidate)) return candidate;
  const base =
    typeof candidate === 'string'
      ? candidate
      : REDACTED;
  let suffix = 2;
  while (collection.has(`${base}#${suffix}`)) suffix += 1;
  return `${base}#${suffix}`;
};

/**
 * Produces a graph-preserving redacted copy.
 *
 * The first pass learns eligible scalar values from sensitive paths. The
 * second pass structurally redacts those paths and removes the same values
 * wherever they were interpolated into diagnostic strings.
 */
export const redact = <T>(
  value: T,
  patterns: readonly string[],
): T => {
  const secrets = sensitiveValues(value, patterns);
  const copies = new WeakMap<object, unknown>();

  const visit = (
    item: unknown,
    path: readonly string[],
  ): unknown => {
    if (pathIsSensitive(path, patterns)) return REDACTED;
    if (typeof item === 'string') return scrub(item, secrets);
    if (typeof item === 'function') {
      return scrub(String(item), secrets);
    }
    if (typeof item === 'symbol') {
      const description = item.description;
      const globalKey = Symbol.keyFor(item);
      const rendered =
        globalKey === undefined
          ? `Symbol(${description ?? ''})`
          : `Symbol.for(${globalKey})`;
      return scrub(rendered, secrets);
    }
    if (
      (typeof item === 'number' || typeof item === 'bigint') &&
      scalarMatches(item, secrets)
    ) {
      return REDACTED;
    }
    if (item === null || typeof item !== 'object') return item;

    const known = copies.get(item);
    if (known !== undefined) return known;

    if (item instanceof Date) {
      assertPrototype(item, Date.prototype, 'Date');
      assertEnumerableKeys(item, 'Date');
      if (scalarMatches(item, secrets)) return REDACTED;
      const output = new Date(item.getTime());
      copies.set(item, output);
      return output;
    }
    if (item instanceof RegExp) {
      assertPrototype(item, RegExp.prototype, 'RegExp');
      assertEnumerableKeys(item, 'RegExp');
      const source = scrub(item.source, secrets);
      let output: RegExp;
      try {
        output = new RegExp(source, item.flags);
      } catch {
        output = new RegExp('\\[REDACTED\\]', item.flags);
      }
      output.lastIndex = item.lastIndex;
      copies.set(item, output);
      return output;
    }
    if (item instanceof Error) {
      assertErrorPrototype(item);
      const output = createErrorCopy(
        item,
        scrub(item.message, secrets),
      );
      copies.set(item, output);
      Object.defineProperty(output, 'name', {
        configurable: true,
        writable: true,
        value: scrub(item.name, secrets),
      });
      if (item.stack === undefined) {
        delete output.stack;
      } else {
        Object.defineProperty(output, 'stack', {
          configurable: true,
          writable: true,
          value: scrub(item.stack, secrets),
        });
      }
      if (Object.hasOwn(item, 'cause')) {
        Object.defineProperty(output, 'cause', {
          configurable: true,
          writable: true,
          value: visit(
            (
              item as Error & {
                cause?: unknown;
              }
            ).cause,
            [...path, 'cause'],
          ),
        });
      }
      if (item instanceof AggregateError) {
        Object.defineProperty(output, 'errors', {
          configurable: true,
          writable: true,
          value: [...item.errors].map((child, index) =>
            visit(child, [
              ...path,
              'errors',
              String(index),
            ]),
          ),
        });
      }
      for (const [key, child] of enumerableDataEntries(
        item,
        item.name || 'Error',
      )) {
        const redactedKey = uniqueKey(
          output,
          scrub(key, secrets),
        );
        Object.defineProperty(output, redactedKey, {
          configurable: true,
          enumerable: true,
          writable: true,
          value: visit(child, [...path, key]),
        });
      }
      return output;
    }
    if (item instanceof ArrayBuffer) {
      assertPrototype(item, ArrayBuffer.prototype, 'ArrayBuffer');
      assertEnumerableKeys(item, 'ArrayBuffer');
      assertFixedArrayBuffer(item);
      const output = ArrayBuffer.prototype.slice.call(item, 0);
      copies.set(item, output);
      return output;
    }
    if (ArrayBuffer.isView(item)) {
      const viewType = assertArrayBufferView(item);
      const buffer = visit(
        item.buffer,
        [...path, '$buffer'],
      );
      if (!(buffer instanceof ArrayBuffer)) {
        throw new TypeError(
          'RuleReplay cannot redact a typed view whose backing buffer was replaced.',
        );
      }
      const output = viewType.create(
        buffer,
        item.byteOffset,
        item.byteLength,
      );
      copies.set(item, output);
      return output;
    }
    if (item instanceof Map) {
      assertPrototype(item, Map.prototype, 'Map');
      assertEnumerableKeys(item, 'Map');
      const output = new Map<unknown, unknown>();
      copies.set(item, output);
      for (const [key, child] of item) {
        const pathPart = String(key);
        const redactedKey = uniqueCollectionValue(
          output,
          visit(key, [...path, pathPart, '$key']),
        );
        output.set(
          redactedKey,
          visit(child, [...path, pathPart]),
        );
      }
      return output;
    }
    if (item instanceof Set) {
      assertPrototype(item, Set.prototype, 'Set');
      assertEnumerableKeys(item, 'Set');
      const output = new Set<unknown>();
      copies.set(item, output);
      let index = 0;
      for (const child of item) {
        output.add(
          uniqueCollectionValue(
            output,
            visit(child, [...path, String(index)]),
          ),
        );
        index += 1;
      }
      return output;
    }
    if (Array.isArray(item)) {
      assertArray(item);
      const output: unknown[] = new Array(item.length);
      copies.set(item, output);
      for (let index = 0; index < item.length; index += 1) {
        if (Object.hasOwn(item, index)) {
          output[index] = visit(item[index], [
            ...path,
            String(index),
          ]);
        }
      }
      return output;
    }

    const objectKind = plainObjectKind(item);
    const output: Record<string, unknown> = Object.create(
      objectKind === 'null' ? null : Object.prototype,
    );
    copies.set(item, output);
    for (const [key, child] of enumerableDataEntries(
      item,
      'object',
    )) {
      const redactedKey = uniqueKey(
        output,
        scrub(key, secrets),
      );
      Object.defineProperty(output, redactedKey, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: visit(child, [...path, key]),
      });
    }
    return output;
  };

  return visit(value, []) as T;
};
