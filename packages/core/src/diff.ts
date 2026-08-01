import { stableStringify } from './hash.js';

export interface SemanticChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const walk = (
  before: unknown,
  after: unknown,
  path: string,
  changes: SemanticChange[],
): void => {
  if (stableStringify(before) === stableStringify(after)) return;

  if (isRecord(before) && isRecord(after)) {
    const keys = new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ]);
    for (const key of [...keys].sort()) {
      const nextPath = path ? `${path}.${key}` : key;
      if (!(key in before)) {
        changes.push({
          path: nextPath,
          kind: 'added',
          after: after[key],
        });
      } else if (!(key in after)) {
        changes.push({
          path: nextPath,
          kind: 'removed',
          before: before[key],
        });
      } else {
        walk(before[key], after[key], nextPath, changes);
      }
    }
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    for (let index = 0; index < length; index += 1) {
      const nextPath = `${path}[${index}]`;
      if (index >= before.length) {
        changes.push({
          path: nextPath,
          kind: 'added',
          after: after[index],
        });
      } else if (index >= after.length) {
        changes.push({
          path: nextPath,
          kind: 'removed',
          before: before[index],
        });
      } else {
        walk(before[index], after[index], nextPath, changes);
      }
    }
    return;
  }

  changes.push({
    path: path || '$',
    kind: 'changed',
    before,
    after,
  });
};

export const semanticDiff = (
  before: unknown,
  after: unknown,
): SemanticChange[] => {
  const changes: SemanticChange[] = [];
  walk(before, after, '', changes);
  return changes;
};

const label = (name: string): string =>
  name
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());

const renderValue = (value: unknown, indent = '  '): string => {
  if (value === undefined) return 'none';
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  return stableStringify(value, 2)
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${indent}${line}`))
    .join('\n');
};

export const formatAuthorityObservations = (
  observations: Readonly<Record<string, unknown>>,
): string =>
  Object.entries(observations)
    .map(
      ([name, observation]) =>
        `${label(name)}:\n${renderValue(observation)
          .split('\n')
          .map(line => `  ${line}`)
          .join('\n')}`,
    )
    .join('\n\n');

export const formatSemanticDiff = (
  beforeName: string,
  before: unknown,
  afterName: string,
  after: unknown,
): string => {
  const changes = semanticDiff(before, after);
  if (changes.length === 0) return 'No semantic differences.';
  return [
    `${label(beforeName)} and ${label(afterName)} disagree:`,
    ...changes.map(change => {
      if (change.kind === 'added') {
        return `  + ${change.path}: ${renderValue(change.after)}`;
      }
      if (change.kind === 'removed') {
        return `  - ${change.path}: ${renderValue(change.before)}`;
      }
      return `  ~ ${change.path}: ${renderValue(
        change.before,
      )} → ${renderValue(change.after)}`;
    }),
  ].join('\n');
};
