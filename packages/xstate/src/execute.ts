import {
  RuleReplayAssertionError,
  deepEqual,
  formatSemanticDiff,
} from '@rulereplay/core';
import type {
  Awaitable,
  RunContext,
} from '@rulereplay/core';
import {
  createActor,
} from 'xstate';
import type {
  AnyStateMachine,
  EventFromLogic,
  InputFrom,
  InspectionEvent,
  Snapshot,
} from 'xstate';
import {
  coverageFrom,
  observeXStateSnapshot,
  transitionObservation,
} from './observations.js';
import {
  recordXStateTierExecution,
} from './evidence.js';
import type {
  XStateActionObservation,
  XStateExecution,
  XStatePath,
  XStateSnapshotObservation,
  XStateTransitionObservation,
} from './types.js';

interface MachineActor<TEvent> {
  start(): MachineActor<TEvent>;
  send(event: TEvent): void;
  getSnapshot(): Snapshot<unknown>;
  stop(): void;
}

const makeActor = <TMachine extends AnyStateMachine>(
  machine: TMachine,
  input: InputFrom<TMachine> | undefined,
  inspect: (event: InspectionEvent) => void,
): MachineActor<EventFromLogic<TMachine>> => {
  const factory = createActor as unknown as (
    logic: AnyStateMachine,
    options: {
      input?: unknown;
      inspect: (event: InspectionEvent) => void;
    },
  ) => MachineActor<EventFromLogic<TMachine>>;
  return factory(machine, {
    ...(input === undefined ? {} : { input }),
    inspect,
  });
};

export interface ExecuteXStatePathOptions<
  TMachine extends AnyStateMachine,
> {
  input?: InputFrom<TMachine>;
  assertExpected?: boolean;
  beforeEvent?: (
    event: EventFromLogic<TMachine>,
    index: number,
    context?: RunContext,
  ) => Awaitable<void>;
  afterEvent?: (
    event: EventFromLogic<TMachine>,
    snapshot: Snapshot<unknown>,
    index: number,
    context?: RunContext,
  ) => Awaitable<void>;
  context?: RunContext;
}

export const executeXStatePath = async <
  TMachine extends AnyStateMachine,
>(
  machine: TMachine,
  path: XStatePath<
    EventFromLogic<TMachine>,
    InputFrom<TMachine>
  >,
  options: ExecuteXStatePathOptions<TMachine> = {},
): Promise<XStateExecution<EventFromLogic<TMachine>>> => {
  recordXStateTierExecution('model');
  const transitions: XStateTransitionObservation[] = [];
  const actions: XStateActionObservation[] = [];
  const actor = makeActor(
    machine,
    options.input ?? path.input,
    event => {
      if (event.type === '@xstate.microstep') {
        transitions.push(
          ...event._transitions.map(transitionObservation),
        );
      }
      if (event.type === '@xstate.action') {
        actions.push({
          type: event.action.type,
          ...(event.action.params === undefined
            ? {}
            : { params: event.action.params }),
        });
      }
    },
  );
  const snapshots: XStateSnapshotObservation[] = [];
  try {
    actor.start();
    snapshots.push(observeXStateSnapshot(actor.getSnapshot()));
    for (let index = 0; index < path.events.length; index += 1) {
      const event = path.events[index];
      if (!event) continue;
      await options.beforeEvent?.(event, index, options.context);
      actor.send(event);
      const snapshot = actor.getSnapshot();
      snapshots.push(observeXStateSnapshot(snapshot));
      await options.afterEvent?.(
        event,
        snapshot,
        index,
        options.context,
      );
    }
  } finally {
    actor.stop();
  }
  const initial =
    snapshots[0] ?? observeXStateSnapshot(actor.getSnapshot());
  const final =
    snapshots.at(-1) ?? observeXStateSnapshot(actor.getSnapshot());
  if (
    options.assertExpected !== false &&
    !deepEqual(path.final, final)
  ) {
    throw new RuleReplayAssertionError(
      `XState path "${path.id}" did not reach its generated final state.\n${formatSemanticDiff(
        'generated model',
        path.final,
        'executed model',
        final,
      )}`,
      {
        pathId: path.id,
        expected: path.final,
        observed: final,
      },
    );
  }
  return {
    pathId: path.id,
    machineId: path.machineId,
    events: path.events,
    snapshots,
    initial,
    final,
    transitions,
    actions,
    coverage: coverageFrom({
      snapshots,
      transitions,
      actions,
    }),
  };
};
