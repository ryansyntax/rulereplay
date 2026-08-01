import type {
  AnyLaw,
  RuleReplayConfig,
  Tier,
} from '@rulereplay/core';

export interface Verification {
  ok: boolean;
  errors: string[];
  warnings: string[];
  coverage: VerificationCoverage;
}

export interface VerificationCoverage {
  readonly criticalLaws: number;
  readonly mappedCriticalLaws: number;
  readonly requiredMappings: number;
  readonly coveredMappings: readonly string[];
  readonly uncoveredMappings: readonly string[];
}

const validPromotion = new Set([
  'always',
  'minimal-counterexamples',
  'confirmed-postgres-failures',
  'never',
]);

export const verifyProject = (
  laws: readonly AnyLaw[],
  config: RuleReplayConfig,
  tiers: Readonly<
    Record<string, Tier | (() => Tier)>
  > = {},
): Verification => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const ids = new Set<string>();
  const coveredMappings = new Set<string>();
  let criticalLaws = 0;
  let mappedCriticalLaws = 0;
  for (const law of laws) {
    if (ids.has(law.id)) {
      errors.push(`Duplicate law id: ${law.id}`);
    }
    ids.add(law.id);
    if (
      law.tags &&
      new Set(law.tags).size !== law.tags.length
    ) {
      errors.push(`Law "${law.id}" contains duplicate tags.`);
    }
    if (
      law.covers &&
      new Set(law.covers).size !== law.covers.length
    ) {
      errors.push(
        `Law "${law.id}" contains duplicate coverage mappings.`,
      );
    }
    for (const mapping of law.covers ?? []) {
      coveredMappings.add(mapping);
    }
    const critical = law.tags?.some(tag =>
      config.criticalTags.includes(tag),
    );
    if (critical) {
      criticalLaws += 1;
      if (law.covers && law.covers.length > 0) {
        mappedCriticalLaws += 1;
      }
    }
    if (
      critical &&
      (!law.covers || law.covers.length === 0)
    ) {
      const message = `Critical law "${law.id}" has no explicit coverage mapping.`;
      if (config.failClosed) {
        errors.push(message);
      } else {
        warnings.push(message);
      }
    }
    if (law.kind === 'atomic') {
      for (const failpoint of law.failAt) {
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(failpoint)) {
          errors.push(
            `Atomic law "${law.id}" has an invalid failpoint: ${failpoint}`,
          );
        }
      }
    }
    for (const [tier, preference] of Object.entries(
      law.tiers ?? {},
    )) {
      if (
        preference.promote &&
        !validPromotion.has(preference.promote)
      ) {
        errors.push(
          `Law "${law.id}" has an unknown promotion policy for ${tier}.`,
        );
      }
      if (
        preference.runs !== undefined &&
        (!Number.isInteger(preference.runs) ||
          preference.runs < 1)
      ) {
        errors.push(
          `Law "${law.id}" has an invalid run count for ${tier}.`,
        );
      }
      if (
        !['pure', 'model'].includes(tier) &&
        preference.promote !== 'never' &&
        !(tier in tiers)
      ) {
        errors.push(
          `Law "${law.id}" declares realistic tier "${tier}" without a configured adapter.`,
        );
      }
    }
    if (!law.description) {
      warnings.push(`Law "${law.id}" has no description.`);
    }
  }
  if (laws.length === 0) {
    warnings.push('No RuleReplay laws were discovered.');
  }
  const uncoveredMappings =
    config.criticalCoverage.filter(
      mapping => !coveredMappings.has(mapping),
    );
  for (const mapping of uncoveredMappings) {
    const message = `Critical coverage mapping "${mapping}" is not covered by any law.`;
    if (config.failClosed) {
      errors.push(message);
    } else {
      warnings.push(message);
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    coverage: {
      criticalLaws,
      mappedCriticalLaws,
      requiredMappings:
        config.criticalCoverage.length,
      coveredMappings: Object.freeze(
        [...coveredMappings].sort(),
      ),
      uncoveredMappings: Object.freeze([
        ...uncoveredMappings,
      ]),
    },
  };
};
