import { RuleReplayConfigurationError } from './errors.js';
import type {
  Authority,
  AuthorityFunction,
  Awaitable,
  Observer,
  RunContext,
} from './types.js';

export const authority = <TWorld, TResult>(definition: {
  name: string;
  run: AuthorityFunction<TWorld, TResult>;
  observe?: Observer<TResult, unknown>;
}): Authority<TWorld, TResult> => {
    if (!definition.name.trim()) {
      throw new RuleReplayConfigurationError(
        'A RuleReplay authority requires a visible name.',
      );
    }
    if (typeof definition.run !== 'function') {
      throw new RuleReplayConfigurationError(
        `Authority "${definition.name}" requires a run function.`,
      );
    }
    return Object.freeze({
      ...definition,
      __ruleReplayAuthority: true as const,
    });
};

export const workerAuthority = <
  TWorld,
  TResult,
  TObservation = TResult,
>(definition: {
  name?: string;
  run: AuthorityFunction<TWorld, TResult>;
  observe?: Observer<TResult, TObservation>;
}): Authority<TWorld, TObservation> =>
  authority({
    name: definition.name ?? 'worker',
    async run(world, context) {
      const result = await definition.run(world, context);
      return definition.observe
        ? definition.observe(result, context)
        : (result as unknown as TObservation);
    },
  });

export const asAuthorityFunction = <TWorld>(
  input:
    | Authority<TWorld, unknown>
    | AuthorityFunction<TWorld, unknown>,
): {
  run: AuthorityFunction<TWorld, unknown>;
  observe?: Observer<unknown, unknown>;
} =>
  typeof input === 'function'
    ? { run: input }
    : { run: input.run, observe: input.observe };

export const mappedAuthority = <TWorld, TResult, TObservation>(
  name: string,
  run: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TResult>,
  observe: (
    result: TResult,
    context: RunContext,
  ) => Awaitable<TObservation>,
): Authority<TWorld, TObservation> =>
  authority({
    name,
    async run(world, context) {
      return observe(await run(world, context), context);
    },
  });
