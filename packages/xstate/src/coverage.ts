import {
  getStateNodes,
} from '@xstate/graph';
import type {
  AnyStateMachine,
  AnyTransitionDefinition,
} from 'xstate';
import {
  namedExecutable,
  transitionObservation,
} from './observations.js';
import type {
  CoverageSection,
  XStateCoverage,
  XStateCoverageReport,
  XStateExecution,
  XStatePath,
} from './types.js';

const section = (
  all: ReadonlySet<string>,
  covered: ReadonlySet<string>,
): CoverageSection => {
  const coveredIds = [...covered]
    .filter(id => all.has(id))
    .sort();
  const missingIds = [...all]
    .filter(id => !covered.has(id))
    .sort();
  return {
    covered: coveredIds.length,
    total: all.size,
    percent:
      all.size === 0
        ? 100
        : Math.round((coveredIds.length / all.size) * 10_000) /
          100,
    coveredIds,
    missingIds,
  };
};

const machineInventory = (
  machine: AnyStateMachine,
): {
  states: Set<string>;
  transitions: Set<string>;
  guards: Set<string>;
  actions: Set<string>;
} => {
  const nodes = getStateNodes(machine);
  const definitions: AnyTransitionDefinition[] = [];
  const stateActions: unknown[] = [];
  for (const node of nodes) {
    for (const transitions of node.transitions.values()) {
      definitions.push(...transitions);
    }
    definitions.push(...(node.always ?? []));
    stateActions.push(...node.entry, ...node.exit);
  }
  return {
    states: new Set(nodes.map(node => node.id)),
    transitions: new Set(
      definitions.map(definition =>
        transitionObservation(definition).id,
      ),
    ),
    guards: new Set(
      definitions
        .map(definition =>
          definition.guard === undefined
            ? undefined
            : namedExecutable(
                definition.guard,
                'anonymous guard',
              ),
        )
        .filter((guard): guard is string => Boolean(guard)),
    ),
    actions: new Set(
      [
        ...definitions.flatMap(definition =>
          definition.actions.map(action =>
            namedExecutable(action, 'anonymous action'),
          ),
        ),
        ...stateActions.map(action =>
          namedExecutable(action, 'anonymous action'),
        ),
      ],
    ),
  };
};

export class XStateCoverageTracker {
  private readonly all: ReturnType<typeof machineInventory>;
  private readonly covered = {
    states: new Set<string>(),
    transitions: new Set<string>(),
    guards: new Set<string>(),
    actions: new Set<string>(),
  };

  constructor(readonly machine: AnyStateMachine) {
    this.all = machineInventory(machine);
  }

  record(
    value:
      | XStateCoverage
      | XStateExecution
      | XStatePath,
  ): void {
    const coverage =
      'coverage' in value ? value.coverage : value;
    for (const key of [
      'states',
      'transitions',
      'guards',
      'actions',
    ] as const) {
      for (const id of coverage[key]) {
        this.covered[key].add(id);
      }
    }
  }

  reset(): void {
    for (const values of Object.values(this.covered)) {
      values.clear();
    }
  }

  report(): XStateCoverageReport {
    return {
      states: section(this.all.states, this.covered.states),
      transitions: section(
        this.all.transitions,
        this.covered.transitions,
      ),
      guards: section(this.all.guards, this.covered.guards),
      actions: section(this.all.actions, this.covered.actions),
    };
  }
}
