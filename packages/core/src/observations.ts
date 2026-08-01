import { stableStringify } from './hash.js';
import {
  pathCanMatchDescendant,
  pathMatches,
} from './path.js';
import type { Observer } from './types.js';

export interface CanonicalOptions {
  sort?: readonly string[];
  omit?: readonly string[];
  normalizeDates?: boolean;
  normalize?: Readonly<
    Record<string, (value: unknown) => unknown>
  >;
}

const compareCanonical = (left: unknown, right: unknown): number =>
  stableStringify(left).localeCompare(stableStringify(right));

const canonicalize = (
  value: unknown,
  options: CanonicalOptions,
  path: readonly string[],
  seen: WeakMap<object, unknown>,
): unknown => {
  if (options.omit?.some(pattern => pathMatches(pattern, path))) {
    return undefined;
  }

  const normalizer = Object.entries(options.normalize ?? {}).find(
    ([pattern]) => pathMatches(pattern, path),
  )?.[1];
  if (normalizer) {
    return normalizer(value);
  }

  if (value instanceof Date) {
    return options.normalizeDates === false
      ? new Date(value)
      : value.toISOString();
  }
  if (typeof value === 'bigint') return value.toString();
  if (
    value === null ||
    typeof value !== 'object' ||
    value instanceof RegExp
  ) {
    return value;
  }
  if (seen.has(value)) return '[circular]';

  if (value instanceof Map) {
    const mapped = [...value.entries()].map(([key, item]) => ({
      key: canonicalize(key, options, [...path, 'key'], seen),
      value: canonicalize(item, options, [...path, 'value'], seen),
    }));
    return mapped.sort(compareCanonical);
  }
  if (value instanceof Set) {
    const mapped = [...value].map((item, index) =>
      canonicalize(item, options, [...path, String(index)], seen),
    );
    return mapped.sort(compareCanonical);
  }
  if (Array.isArray(value)) {
    seen.set(value, []);
    const mapped = value.map((item, index) =>
      canonicalize(item, options, [...path, String(index)], seen),
    );
    seen.delete(value);
    return options.sort?.some(pattern => pathMatches(pattern, path))
      ? mapped.sort(compareCanonical)
      : mapped;
  }

  const output: Record<string, unknown> = {};
  seen.set(value, output);
  for (const key of Object.keys(value as object).sort()) {
    const childPath = [...path, key];
    const mayMatter =
      !options.omit ||
      !options.omit.some(
        pattern =>
          pathMatches(pattern, childPath) &&
          !pathCanMatchDescendant(pattern, childPath),
      );
    if (!mayMatter) continue;
    const item = canonicalize(
      (value as Record<string, unknown>)[key],
      options,
      childPath,
      seen,
    );
    if (
      item !== undefined ||
      !options.omit?.some(pattern => pathMatches(pattern, childPath))
    ) {
      output[key] = item;
    }
  }
  seen.delete(value);
  return output;
};

export const canonical = <T = unknown>(
  options: CanonicalOptions = {},
): Observer<T, unknown> => value =>
  canonicalize(value, options, [], new WeakMap());

export const identityObservation = <T>(value: T): T => value;
