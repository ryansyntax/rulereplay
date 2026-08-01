import * as fc from 'fast-check';
import {
  RuleReplayConfigurationError,
  contentHash,
  stableStringify,
} from '@rulereplay/core';
import type {
  AnyStateMachine,
  EventFromLogic,
  InputFrom,
  Snapshot,
  SnapshotFrom,
} from 'xstate';
import {
  getInitialSnapshot,
  getNextSnapshot,
} from 'xstate';
import {
  coverageFrom,
  observeXStateSnapshot,
  transitionObservation,
} from './observations.js';
import type {
  XStatePath,
  XStateSnapshotObservation,
  XStateTransitionObservation,
} from './types.js';

export interface FromMachineOptions<
  TMachine extends AnyStateMachine,
> {
  strategy?: 'shortest' | 'simple';
  input?: InputFrom<TMachine>;
  events?:
    | readonly EventFromLogic<TMachine>[]
    | ((
        snapshot: SnapshotFrom<TMachine>,
      ) => readonly EventFromLogic<TMachine>[]);
  maxSteps?: number;
  maxPaths?: number;
  traversalLimit?: number;
  includeInitial?: boolean;
  toState?: (snapshot: SnapshotFrom<TMachine>) => boolean;
  stopWhen?: (snapshot: SnapshotFrom<TMachine>) => boolean;
  serializeState?: (snapshot: SnapshotFrom<TMachine>) => string;
}

const validateLimit = (
  value: number,
  label: string,
  minimum: number,
): number => {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RuleReplayConfigurationError(
      `${label} must be an integer greater than or equal to ${minimum}.`,
    );
  }
  return value;
};

const activeNodes = (snapshot: unknown): Array<{
  id: string;
  transitions?: Map<string, unknown[]>;
}> => {
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !('_nodes' in snapshot) ||
    !Array.isArray(
      (snapshot as { _nodes?: unknown })._nodes,
    )
  ) {
    return [];
  }
  return (
    snapshot as {
      _nodes: Array<{
        id: string;
        transitions?: Map<string, unknown[]>;
      }>;
    }
  )._nodes;
};

const defaultEvents = <TMachine extends AnyStateMachine>(
  machine: TMachine,
): EventFromLogic<TMachine>[] =>
  machine.events.map(
    type => ({ type }) as EventFromLogic<TMachine>,
  );

const initialSnapshot = <TMachine extends AnyStateMachine>(
  machine: TMachine,
  input: InputFrom<TMachine> | undefined,
): SnapshotFrom<TMachine> => {
  const read = getInitialSnapshot as unknown as (
    logic: AnyStateMachine,
    input?: unknown,
  ) => Snapshot<unknown>;
  return read(machine, input) as SnapshotFrom<TMachine>;
};

const nextSnapshot = <TMachine extends AnyStateMachine>(
  machine: TMachine,
  snapshot: SnapshotFrom<TMachine>,
  event: EventFromLogic<TMachine>,
): SnapshotFrom<TMachine> => {
  const transition = getNextSnapshot as unknown as (
    logic: AnyStateMachine,
    snapshot: Snapshot<unknown>,
    event: { type: string },
  ) => Snapshot<unknown>;
  return transition(
    machine,
    snapshot,
    event,
  ) as SnapshotFrom<TMachine>;
};

const eventIsHandled = (
  snapshot: unknown,
  eventType: string,
): boolean =>
  activeNodes(snapshot).some(
    node => (node.transitions?.get(eventType)?.length ?? 0) > 0,
  );

const transitionsForStep = (
  before: unknown,
  event: { type: string },
  after: unknown,
): XStateTransitionObservation[] => {
  const afterNodes = new Set(
    activeNodes(after).map(node => node.id),
  );
  const candidates = activeNodes(before).flatMap(node =>
    (node.transitions?.get(event.type) ?? []).map(
      transition => transition,
    ),
  );
  const matching = candidates.filter(candidate => {
    if (!candidate || typeof candidate !== 'object') return false;
    const targets = (
      candidate as {
        target?: Array<{ id: string }>;
      }
    ).target;
    if (!targets || targets.length === 0) return true;
    return targets.some(target => afterNodes.has(target.id));
  });
  const selected = matching[0] ?? candidates[0];
  return selected
    ? [
        transitionObservation(
          selected as Parameters<typeof transitionObservation>[0],
        ),
      ]
    : [];
};

const toRuleReplayPath = <
  TMachine extends AnyStateMachine,
>(
  machine: TMachine,
  raw: {
    snapshots: readonly SnapshotFrom<TMachine>[];
    events: readonly EventFromLogic<TMachine>[];
  },
  input: InputFrom<TMachine> | undefined,
): XStatePath<EventFromLogic<TMachine>, InputFrom<TMachine>> => {
  const snapshots = raw.snapshots.map(snapshot =>
    observeXStateSnapshot(snapshot),
  );
  const events = [...raw.events];
  const transitions: XStateTransitionObservation[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const previous = raw.snapshots[index];
    const current = raw.snapshots[index + 1];
    const event = events[index];
    if (previous && current && event) {
      transitions.push(
        ...transitionsForStep(
          previous,
          event,
          current,
        ),
      );
    }
  }
  const initial =
    snapshots[0] ??
    observeXStateSnapshot(
      initialSnapshot(machine, input),
    );
  const final =
    snapshots.at(-1) ??
    initial;
  const machineId =
    typeof machine.id === 'string' ? machine.id : 'machine';
  const id = contentHash(
    {
      machineId,
      input,
      events,
      final: final.value,
    },
    20,
  );
  const description = `${machineId}: ${
    events.length === 0
      ? 'initial state'
      : events.map(event => event.type).join(' → ')
  } → ${stableStringify(final.value)}`;
  return {
    __ruleReplayXStatePath: true,
    id,
    machineId,
    description,
    weight: events.length,
    events,
    states: snapshots,
    initial,
    final,
    coverage: coverageFrom({
      snapshots,
      transitions,
    }),
    ...(input === undefined ? {} : { input }),
  };
};

export const pathsFromMachine = <
  TMachine extends AnyStateMachine,
>(
  machine: TMachine,
  options: FromMachineOptions<TMachine> = {},
): Array<
  XStatePath<EventFromLogic<TMachine>, InputFrom<TMachine>>
> => {
  const maxSteps = validateLimit(
    options.maxSteps ?? 8,
    'maxSteps',
    0,
  );
  const maxPaths = validateLimit(
    options.maxPaths ?? 250,
    'maxPaths',
    1,
  );
  const traversalLimit = validateLimit(
    options.traversalLimit ?? 10_000,
    'traversalLimit',
    1,
  );
  const includeInitial = options.includeInitial ?? true;
  const firstSnapshot = initialSnapshot(
    machine,
    options.input,
  );
  const serializeState =
    options.serializeState ??
    ((snapshot: SnapshotFrom<TMachine>) =>
      stableStringify(observeXStateSnapshot(snapshot)));
  interface PendingPath {
    snapshots: SnapshotFrom<TMachine>[];
    events: EventFromLogic<TMachine>[];
    visited: Set<string>;
  }
  const firstKey = serializeState(firstSnapshot);
  const queue: PendingPath[] = [
    {
      snapshots: [firstSnapshot],
      events: [],
      visited: new Set([firstKey]),
    },
  ];
  const globalVisited = new Set([firstKey]);
  const rawPaths: PendingPath[] = [];
  let traversals = 0;
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    const snapshot = current.snapshots.at(-1);
    if (!snapshot) continue;
    if (
      (includeInitial || current.events.length > 0) &&
      (!options.toState || options.toState(snapshot))
    ) {
      rawPaths.push(current);
    }
    if (
      current.events.length >= maxSteps ||
      options.stopWhen?.(snapshot)
    ) {
      continue;
    }
    const availableEvents =
      typeof options.events === 'function'
        ? options.events(snapshot)
        : options.events ?? defaultEvents(machine);
    for (const event of availableEvents) {
      if (!eventIsHandled(snapshot, event.type)) continue;
      traversals += 1;
      if (traversals > traversalLimit) {
        throw new RuleReplayConfigurationError(
          `Machine "${machine.id}" exceeded traversalLimit=${traversalLimit} while generating paths. Reduce maxSteps, narrow events, or raise traversalLimit explicitly.`,
        );
      }
      const next = nextSnapshot(machine, snapshot, event);
      const key = serializeState(next);
      const alreadyVisited =
        options.strategy === 'simple'
          ? current.visited.has(key)
          : globalVisited.has(key);
      if (alreadyVisited) continue;
      globalVisited.add(key);
      queue.push({
        snapshots: [...current.snapshots, next],
        events: [...current.events, event],
        visited: new Set([...current.visited, key]),
      });
    }
  }
  const unique = new Map<
    string,
    XStatePath<EventFromLogic<TMachine>, InputFrom<TMachine>>
  >();
  for (const rawPath of rawPaths) {
    const path = toRuleReplayPath(
      machine,
      rawPath,
      options.input,
    );
    unique.set(path.id, path);
  }
  return [...unique.values()]
    .sort(
      (left, right) =>
        left.events.length - right.events.length ||
        left.id.localeCompare(right.id),
    )
    .slice(0, maxPaths);
};

export const fromMachine = <
  TMachine extends AnyStateMachine,
>(
  machine: TMachine,
  options: FromMachineOptions<TMachine> = {},
): fc.Arbitrary<
  XStatePath<EventFromLogic<TMachine>, InputFrom<TMachine>>
> => {
  const paths = pathsFromMachine(machine, options);
  const first = paths[0];
  if (!first) {
    throw new RuleReplayConfigurationError(
      `Machine "${machine.id}" produced no paths within maxSteps=${String(
        options.maxSteps ?? 8,
      )}.`,
    );
  }
  return fc
    .constantFrom(first, ...paths.slice(1))
    .map(path => structuredClone(path));
};
