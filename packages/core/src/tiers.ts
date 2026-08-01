import { RuleReplayConfigurationError } from './errors.js';
import type {
  Awaitable,
  LawCaseResult,
  Tier,
  TierExecutionInput,
  TierName,
  RunContext,
  UnknownRecord,
} from './types.js';

export interface TierDefinition {
  name: TierName;
  runs?: number;
  authoritative?: boolean;
  behaviorFingerprint?: unknown;
  setup?: () => Awaitable<void>;
  execute?: (
    input: TierExecutionInput,
  ) => Awaitable<LawCaseResult>;
  teardown?: () => Awaitable<void>;
  metadata?: (
    context?: RunContext,
  ) => Awaitable<UnknownRecord>;
}

export const defineTier = (
  definition: TierDefinition,
): Tier => {
  if (!definition.name.trim()) {
    throw new RuleReplayConfigurationError(
      'A RuleReplay tier requires a visible name.',
    );
  }
  if (
    definition.runs !== undefined &&
    (!Number.isInteger(definition.runs) ||
      definition.runs < 1)
  ) {
    throw new RuleReplayConfigurationError(
      `Tier "${definition.name}" requires a positive integer run count.`,
    );
  }
  if (
    definition.authoritative === true &&
    typeof definition.execute !== 'function'
  ) {
    throw new RuleReplayConfigurationError(
      `Authoritative tier "${definition.name}" requires an execute boundary. Use the integration adapter that exercises this tier instead of relabelling a pure run.`,
    );
  }
  return Object.freeze({
    ...definition,
    __ruleReplayTier: true as const,
  });
};

export const pure = (
  options: { runs?: number } = {},
): Tier =>
  defineTier({
    name: 'pure',
    runs: options.runs,
    behaviorFingerprint: '@rulereplay/core:pure:v1',
  });

export const model = (
  options: { runs?: number } = {},
): Tier =>
  defineTier({
    name: 'model',
    runs: options.runs,
  });
