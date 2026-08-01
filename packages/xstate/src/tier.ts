import {
  RuleReplayConfigurationError,
  defineTier,
} from '@rulereplay/core';
import type {
  LawCaseResult,
  RunContext,
  Tier,
} from '@rulereplay/core';
import type { XStateCoverageTracker } from './coverage.js';
import {
  xstateTierStorage,
} from './evidence.js';
import type {
  XStateTierEvidence,
} from './evidence.js';

export const xstateTier = (
  options: {
    runs?: number;
    coverage?: XStateCoverageTracker;
  } = {},
): Tier => {
  const metadata = new WeakMap<
    RunContext,
    XStateTierEvidence
  >();
  return defineTier({
    name: 'model',
    runs: options.runs,
    async execute(input) {
      const evidence: XStateTierEvidence = {
        modelExecutions: 0,
        runtimeExecutions: 0,
      };
      const outcome = await xstateTierStorage.run(
        evidence,
        async (): Promise<
          | {
              status: 'fulfilled';
              value: LawCaseResult;
            }
          | {
              status: 'rejected';
              reason: unknown;
            }
        > => {
          try {
            return {
              status: 'fulfilled',
              value: await input.execute(),
            };
          } catch (reason) {
            return { status: 'rejected', reason };
          }
        },
      );
      metadata.set(input.context, { ...evidence });
      if (
        evidence.modelExecutions === 0 &&
        evidence.runtimeExecutions === 0
      ) {
        const boundaryError =
          new RuleReplayConfigurationError(
            `Model tier for law "${input.law.id}" did not execute an XState model or runtime path. Use xstateModelAuthority(), runtimePathAuthority(), or executeXStatePath() in this law.`,
          );
        if (outcome.status === 'rejected') {
          throw new AggregateError(
            [outcome.reason, boundaryError],
            `Law "${input.law.id}" failed without exercising its XState boundary.`,
          );
        }
        throw boundaryError;
      }
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    },
    metadata: context => {
      const evidence = context
        ? metadata.get(context)
        : undefined;
      return {
        adapter: '@rulereplay/xstate',
        modelExecutions: evidence?.modelExecutions ?? 0,
        runtimeExecutions: evidence?.runtimeExecutions ?? 0,
        ...(options.coverage
          ? { xstateCoverage: options.coverage.report() }
          : {}),
      };
    },
  });
};
