import {
  REDACTED,
  semanticDiff,
  stableStringify,
} from '@rulereplay/core';
import type {
  SemanticChange,
} from '@rulereplay/core';
import type {
  ComplexityMeasure,
  WorldItemView,
} from './types.js';

export const isRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value);

export const humanLabel = (value: string): string =>
  value
    .replace(/\[(\d+)\]/g, ' $1 ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, character => character.toUpperCase());

export const valueText = (
  value: unknown,
  maximum = 360,
): string => {
  let rendered: string;
  if (value === undefined) return 'Not recorded';
  if (value === null) return 'null';
  if (typeof value === 'string') rendered = value;
  else if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    rendered = String(value);
  } else {
    rendered = stableStringify(value, 2);
  }
  return rendered.length <= maximum
    ? rendered
    : `${rendered.slice(0, Math.max(0, maximum - 1))}…`;
};

export const valuesEqual = (
  left: unknown,
  right: unknown,
): boolean => stableStringify(left) === stableStringify(right);

const scalarIsNonDefault = (value: unknown): boolean =>
  value !== null &&
  value !== undefined &&
  value !== false &&
  value !== 0 &&
  value !== '';

export const measureComplexity = (
  value: unknown,
  options: {
    readonly eventCount?: number;
    readonly transformationCount?: number;
    readonly domain?: Readonly<Record<string, number>>;
  } = {},
): ComplexityMeasure => {
  let objectNodes = 0;
  let collectionItems = 0;
  let actionCount = 0;
  let contenderCount = 0;
  let nonDefaultScalars = 0;

  const visit = (item: unknown, key = ''): void => {
    if (Array.isArray(item)) {
      objectNodes += 1;
      collectionItems += item.length;
      if (/actions?|events?|steps?|operations?/i.test(key)) {
        actionCount += item.length;
      }
      if (/contenders?|actors?|requests?|workers?/i.test(key)) {
        contenderCount += item.length;
      }
      item.forEach(child => visit(child, key));
      return;
    }
    if (isRecord(item)) {
      objectNodes += 1;
      for (const [childKey, child] of Object.entries(item)) {
        visit(child, childKey);
      }
      return;
    }
    if (scalarIsNonDefault(item)) nonDefaultScalars += 1;
  };
  visit(value);

  const serialized = stableStringify(value);
  return {
    serializedBytes: Buffer.byteLength(serialized, 'utf8'),
    objectNodes,
    collectionItems,
    actionCount,
    contenderCount,
    eventCount: options.eventCount ?? 0,
    transformationCount: options.transformationCount ?? 0,
    nonDefaultScalars,
    domain: Object.freeze({ ...(options.domain ?? {}) }),
  };
};

export const mergeComplexity = (
  measured: ComplexityMeasure,
  supplied: Partial<ComplexityMeasure> | undefined,
  domain: Readonly<Record<string, number>> | undefined,
): ComplexityMeasure => ({
  serializedBytes:
    supplied?.serializedBytes ?? measured.serializedBytes,
  objectNodes: supplied?.objectNodes ?? measured.objectNodes,
  collectionItems:
    supplied?.collectionItems ?? measured.collectionItems,
  actionCount: supplied?.actionCount ?? measured.actionCount,
  contenderCount:
    supplied?.contenderCount ?? measured.contenderCount,
  eventCount: supplied?.eventCount ?? measured.eventCount,
  transformationCount:
    supplied?.transformationCount ??
    measured.transformationCount,
  nonDefaultScalars:
    supplied?.nonDefaultScalars ??
    measured.nonDefaultScalars,
  domain: Object.freeze({
    ...measured.domain,
    ...supplied?.domain,
    ...domain,
  }),
});

const collectionSummary = (
  key: string,
  value: readonly unknown[],
): string => {
  const noun = humanLabel(key).toLowerCase();
  return `${String(value.length)} ${noun || 'items'}`;
};

export const worldItems = (
  world: unknown,
  displayFields: readonly {
    readonly path: string;
    readonly singular: string;
    readonly plural: string;
  }[] = [],
): readonly WorldItemView[] => {
  if (Array.isArray(world)) {
    const display = displayFields.find(
      field => field.path === '' || field.path === '$',
    );
    const noun =
      world.length === 1
        ? display?.singular ?? 'item'
        : display?.plural ?? 'items';
    return [
      {
        path: '$',
        label: display
          ? humanLabel(display.plural)
          : 'Generated items',
        value: `${String(world.length)} ${noun}`,
        status: world.includes(REDACTED)
          ? 'redacted'
          : 'recorded',
      },
    ];
  }
  if (!isRecord(world)) {
    return [
      {
        path: '$',
        label: 'Generated value',
        value: valueText(world),
        status: world === REDACTED ? 'redacted' : 'recorded',
      },
    ];
  }
  const entries = Object.entries(world).slice(0, 16);
  if (entries.length === 0) {
    return [
      {
        path: '$',
        label: 'Generated world',
        value: 'Empty object',
        status: 'recorded',
      },
    ];
  }
  return entries.map(([key, value]) => {
    const display = displayFields.find(
      field => field.path === key,
    );
    const collectionValue =
      Array.isArray(value) && display
        ? `${String(value.length)} ${
            value.length === 1
              ? display.singular
              : display.plural
          }`
        : undefined;
    return {
      path: `world.${key}`,
      label: display
        ? humanLabel(display.plural)
        : humanLabel(key),
      value: Array.isArray(value)
        ? collectionValue ??
          collectionSummary(key, value)
        : valueText(value, 160),
      status:
        value === REDACTED ||
        (Array.isArray(value) &&
          value.includes(REDACTED))
          ? 'redacted'
          : 'recorded',
    };
  });
};

const pathParts = (path: string): readonly string[] =>
  path === '$'
    ? []
    : path
        .replace(/\[(\d+)\]/g, '.$1')
        .split('.')
        .filter(Boolean);

export const valueAtPath = (
  value: unknown,
  path: string,
): unknown => {
  let current = value;
  for (const part of pathParts(path)) {
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
      continue;
    }
    if (!isRecord(current)) return undefined;
    current = current[part];
  }
  return current;
};

export const collectRedactedPaths = (
  value: unknown,
): readonly string[] => {
  const paths: string[] = [];
  const visit = (item: unknown, path: string): void => {
    if (item === REDACTED) {
      paths.push(path || '$');
      return;
    }
    if (Array.isArray(item)) {
      item.forEach((child, index) =>
        visit(child, `${path}[${String(index)}]`),
      );
      return;
    }
    if (!isRecord(item)) return;
    for (const [key, child] of Object.entries(item)) {
      visit(child, path ? `${path}.${key}` : key);
    }
  };
  visit(value, '');
  return [...new Set(paths)].sort();
};

export const summarizeReduction = (
  changes: readonly SemanticChange[],
): string => {
  if (changes.length === 0) return 'Retained the same recorded world';
  const removed = changes.filter(
    change => change.kind === 'removed',
  ).length;
  const added = changes.filter(
    change => change.kind === 'added',
  ).length;
  const changed = changes.length - removed - added;
  const parts = [
    ...(removed > 0
      ? [`removed ${String(removed)} value${removed === 1 ? '' : 's'}`]
      : []),
    ...(changed > 0
      ? [`simplified ${String(changed)} value${changed === 1 ? '' : 's'}`]
      : []),
    ...(added > 0
      ? [`introduced ${String(added)} replacement value${added === 1 ? '' : 's'}`]
      : []),
  ];
  return parts.length > 0
    ? `${parts.join(', ')}`
    : 'Reduced the recorded world';
};

export const transitionChanges = (
  before: unknown,
  after: unknown,
): readonly SemanticChange[] =>
  before === undefined || after === undefined
    ? []
    : semanticDiff(before, after);

export const historyLabel = (
  entry: Record<string, unknown>,
  fallback: string,
): string => {
  for (const key of [
    'label',
    'event',
    'checkpoint',
    'failpoint',
    'name',
    'type',
  ]) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) {
      return humanLabel(value);
    }
  }
  return fallback;
};
