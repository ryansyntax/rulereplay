import {
  contentHash,
  stableParse,
  stableStringify,
} from '@rulereplay/core';
import type {
  AnyTransitionDefinition,
  Snapshot,
} from 'xstate';
import type {
  XStateCoverage,
  XStateSnapshotObservation,
  XStateTransitionObservation,
} from './types.js';

const serializable = (value: unknown): unknown => {
  if (value === undefined) return undefined;
  return stableParse(stableStringify(value));
};

const stringProperty = (
  value: unknown,
  property: string,
): string | undefined => {
  if (
    value &&
    typeof value === 'object' &&
    property in value &&
    typeof (value as Record<string, unknown>)[property] === 'string'
  ) {
    return (value as Record<string, string>)[property];
  }
  return undefined;
};

export const namedExecutable = (
  value: unknown,
  fallback: string,
): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'function') return value.name || fallback;
  return stringProperty(value, 'type') ?? fallback;
};

export const observeXStateSnapshot = <
  TContext = unknown,
>(
  snapshot: Snapshot<unknown>,
): XStateSnapshotObservation<TContext> => {
  const record = snapshot as Snapshot<unknown> &
    Record<string, unknown>;
  const tags =
    record.tags instanceof Set
      ? [...record.tags].map(String).sort()
      : [];
  const nodes = Array.isArray(record._nodes)
    ? record._nodes
        .map(node => stringProperty(node, 'id'))
        .filter((id): id is string => Boolean(id))
        .sort()
    : [];
  return {
    value: serializable(record.value),
    context: serializable(record.context) as TContext,
    status:
      typeof record.status === 'string'
        ? record.status
        : 'unknown',
    tags,
    nodeIds: nodes,
    ...(record.output === undefined
      ? {}
      : { output: serializable(record.output) }),
    ...(record.error === undefined
      ? {}
      : { error: serializable(record.error) }),
  };
};

export const transitionObservation = (
  transition: AnyTransitionDefinition,
): XStateTransitionObservation => {
  const source = transition.source?.id ?? 'unknown';
  const targets =
    transition.target?.map(target => target.id).sort() ?? [];
  const guard =
    transition.guard === undefined
      ? undefined
      : namedExecutable(transition.guard, 'anonymous guard');
  const actions = transition.actions.map(action =>
    namedExecutable(action, 'anonymous action'),
  );
  const identity = {
    source,
    targets,
    eventType: transition.eventType,
    guard,
    actions,
  };
  return {
    id: `${source}:${transition.eventType}:${contentHash(
      identity,
      12,
    )}`,
    source,
    targets,
    eventType: transition.eventType,
    ...(guard ? { guard } : {}),
    actions,
  };
};

export const coverageFrom = (input: {
  snapshots: readonly XStateSnapshotObservation[];
  transitions?: readonly XStateTransitionObservation[];
  actions?: readonly { type: string }[];
}): XStateCoverage => ({
  states: [
    ...new Set(
      input.snapshots.flatMap(snapshot => snapshot.nodeIds),
    ),
  ].sort(),
  transitions: [
    ...new Set(
      (input.transitions ?? []).map(transition => transition.id),
    ),
  ].sort(),
  guards: [
    ...new Set(
      (input.transitions ?? [])
        .map(transition => transition.guard)
        .filter((guard): guard is string => Boolean(guard)),
    ),
  ].sort(),
  actions: [
    ...new Set(
      [
        ...(input.transitions ?? []).flatMap(
          transition => transition.actions,
        ),
        ...(input.actions ?? []).map(action => action.type),
      ],
    ),
  ].sort(),
});
