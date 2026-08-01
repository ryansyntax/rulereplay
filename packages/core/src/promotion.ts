import { RuleReplayConfigurationError } from './errors.js';
import type {
  Tier,
} from './types.js';

export interface PromotionPlanTier {
  readonly tier: Tier;
  /**
   * Maximum laws executing in this tier at once. When omitted, the run uses
   * the tier-specific RuleReplay performance configuration.
   */
  readonly concurrency?: number;
}

export interface PromotionPlan {
  readonly __ruleReplayPromotionPlan: true;
  readonly version: 1;
  readonly name: string;
  readonly tiers: readonly PromotionPlanTier[];
}

export interface PromotionPlanDefinition {
  readonly name?: string;
  readonly tiers: readonly (
    | Tier
    | PromotionPlanTier
  )[];
}

const isTier = (value: Tier | PromotionPlanTier): value is Tier =>
  '__ruleReplayTier' in value &&
  value.__ruleReplayTier === true;

export const promotionPlan = (
  definition: PromotionPlanDefinition,
): PromotionPlan => {
  const name = definition.name ?? 'default promotion plan';
  if (!name.trim() || name.trim() !== name) {
    throw new RuleReplayConfigurationError(
      'A promotion plan requires a visible, unpadded name.',
    );
  }
  if (definition.tiers.length === 0) {
    throw new RuleReplayConfigurationError(
      `Promotion plan "${name}" requires at least one tier.`,
    );
  }
  const tiers = definition.tiers.map((input, index) => {
    const entry = isTier(input)
      ? { tier: input }
      : input;
    if (
      !entry.tier ||
      entry.tier.__ruleReplayTier !== true
    ) {
      throw new RuleReplayConfigurationError(
        `Promotion plan "${name}" tier ${index} is not a RuleReplay tier.`,
      );
    }
    if (
      entry.concurrency !== undefined &&
      (!Number.isInteger(entry.concurrency) ||
        entry.concurrency < 1)
    ) {
      throw new RuleReplayConfigurationError(
        `Promotion plan "${name}" tier "${entry.tier.name}" requires positive integer concurrency.`,
      );
    }
    return Object.freeze({
      tier: entry.tier,
      ...(entry.concurrency === undefined
        ? {}
        : { concurrency: entry.concurrency }),
    });
  });
  const names = tiers.map(entry => entry.tier.name);
  const duplicate = names.find(
    (name, index) => names.indexOf(name) !== index,
  );
  if (duplicate) {
    throw new RuleReplayConfigurationError(
      `Promotion plan "${name}" contains duplicate tier "${duplicate}".`,
    );
  }
  return Object.freeze({
    __ruleReplayPromotionPlan: true as const,
    version: 1 as const,
    name,
    tiers: Object.freeze(tiers),
  });
};
