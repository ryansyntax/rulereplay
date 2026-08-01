import {
  RuleReplayConfigurationError,
  authority,
} from '@rulereplay/core';
import type {
  Authority,
  Awaitable,
  RunContext,
} from '@rulereplay/core';
import type {
  AnyStateMachine,
  EventFromLogic,
  InputFrom,
} from 'xstate';
import type { XStateCoverageTracker } from './coverage.js';
import {
  executeXStatePath,
} from './execute.js';
import {
  recordXStateTierExecution,
} from './evidence.js';
import type {
  RuntimePathExecution,
  XStateExecution,
  XStatePath,
} from './types.js';

export const xstateModelAuthority = <
  TWorld,
  TMachine extends AnyStateMachine,
>(options: {
  name?: string;
  machine: TMachine;
  path: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<
    XStatePath<
      EventFromLogic<TMachine>,
      InputFrom<TMachine>
    >
  >;
  input?: (
    world: TWorld,
  ) => Awaitable<InputFrom<TMachine> | undefined>;
  tracker?: XStateCoverageTracker;
}): Authority<
  TWorld,
  XStateExecution<EventFromLogic<TMachine>>
> =>
  authority({
    name: options.name ?? 'xstate-model',
    async run(world, context) {
      const path = await options.path(world, context);
      const execution = await executeXStatePath(
        options.machine,
        path,
        {
          ...(options.input
            ? { input: await options.input(world) }
            : {}),
          context,
        },
      );
      options.tracker?.record(execution);
      return execution;
    },
    observe: execution => execution.final,
  });

export const runtimePathAuthority = <
  TWorld,
  TEvent extends { type: string },
  TRuntime,
  TResult = unknown,
  TObservation = unknown,
>(options: {
  name?: string;
  path: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<XStatePath<TEvent>>;
  create: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TRuntime>;
  actions: Readonly<
    Record<
      string,
      (
        runtime: TRuntime,
        event: TEvent,
        context: RunContext,
      ) => Awaitable<TResult>
    >
  >;
  observe: (
    runtime: TRuntime,
    context: RunContext,
  ) => Awaitable<TObservation>;
  failClosed?: boolean;
}): Authority<
  TWorld,
  RuntimePathExecution<TEvent, TResult, TObservation>
> =>
  authority({
    name: options.name ?? 'runtime',
    async run(
      world,
      context,
    ): Promise<
      RuntimePathExecution<TEvent, TResult, TObservation>
    > {
      recordXStateTierExecution('runtime');
      const path = await options.path(world, context);
      const runtime = await options.create(world, context);
      const results: TResult[] = [];
      for (const event of path.events) {
        const action = options.actions[event.type];
        if (!action) {
          if (options.failClosed !== false) {
            throw new RuleReplayConfigurationError(
              `Runtime authority "${
                options.name ?? 'runtime'
              }" has no action mapping for XState event "${
                event.type
              }".`,
            );
          }
          continue;
        }
        results.push(await action(runtime, event, context));
      }
      return {
        pathId: path.id,
        events: path.events,
        results: results as readonly TResult[],
        final: await options.observe(runtime, context),
      };
    },
    observe: execution => execution.final,
  });
