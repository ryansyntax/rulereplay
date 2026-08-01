import { stableStringify } from './hash.js';
import { getAtPath, splitPath } from './path.js';
import type {
  ComplexityMeasure,
  WorldDisplayField,
} from './types.js';

export interface MeasureComplexityOptions {
  readonly actionCount?: number;
  readonly contenderCount?: number;
  readonly eventCount?: number;
  readonly transformationCount?: number;
  readonly displayFields?: readonly WorldDisplayField[];
}

const collectionLength = (value: unknown): number | undefined => {
  if (Array.isArray(value)) return value.length;
  if (value instanceof Map || value instanceof Set) {
    return value.size;
  }
  return undefined;
};

const domainCounts = (
  world: unknown,
  fields: readonly WorldDisplayField[],
): Readonly<Record<string, number>> =>
  Object.freeze(
    Object.fromEntries(
      fields.flatMap(field => {
        const value = getAtPath(world, splitPath(field.path));
        const count = collectionLength(value);
        if (count === undefined) return [];
        const label = count === 1 ? field.singular : field.plural;
        return [[label, count] as const];
      }),
    ),
  );

export const measureComplexity = (
  world: unknown,
  options: MeasureComplexityOptions = {},
): ComplexityMeasure => {
  const visited = new WeakSet<object>();
  let objectNodes = 0;
  let collectionItems = 0;
  let nonDefaultScalars = 0;

  const visit = (value: unknown): void => {
    if (
      value === null ||
      (typeof value !== 'object' &&
        typeof value !== 'function')
    ) {
      if (
        value !== undefined &&
        value !== null &&
        value !== false &&
        value !== 0 &&
        value !== ''
      ) {
        nonDefaultScalars += 1;
      }
      return;
    }
    if (visited.has(value)) return;
    visited.add(value);
    objectNodes += 1;

    if (Array.isArray(value)) {
      collectionItems += value.length;
      value.forEach(visit);
      return;
    }
    if (value instanceof Map) {
      collectionItems += value.size;
      for (const [key, item] of value) {
        visit(key);
        visit(item);
      }
      return;
    }
    if (value instanceof Set) {
      collectionItems += value.size;
      for (const item of value) visit(item);
      return;
    }
    for (const item of Object.values(value)) visit(item);
  };
  visit(world);

  return Object.freeze({
    serializedBytes: Buffer.byteLength(
      stableStringify(world),
      'utf8',
    ),
    objectNodes,
    collectionItems,
    actionCount: options.actionCount ?? 0,
    contenderCount: options.contenderCount ?? 0,
    eventCount: options.eventCount ?? 0,
    transformationCount:
      options.transformationCount ?? 0,
    nonDefaultScalars,
    domain: domainCounts(
      world,
      options.displayFields ?? [],
    ),
  });
};
