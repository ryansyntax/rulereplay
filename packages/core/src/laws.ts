import { RuleReplayConfigurationError } from './errors.js';
import { registerLaw } from './registry.js';
import type {
  Assertion,
  AtomicLaw,
  AuthorityInput,
  InvariantLaw,
  MetamorphLaw,
  ParityLaw,
  RaceLaw,
} from './types.js';

const ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

const validateBase = (law: {
  id: string;
  tags?: readonly string[];
  covers?: readonly string[];
}): void => {
  if (!law.id || !ID_PATTERN.test(law.id)) {
    throw new RuleReplayConfigurationError(
      `Law id "${law.id}" is invalid. Use lowercase product language separated by dots, dashes, or underscores.`,
    );
  }
  if (law.tags?.some(tag => tag.trim() !== tag || tag.length === 0)) {
    throw new RuleReplayConfigurationError(
      `Law "${law.id}" contains an empty or padded tag.`,
    );
  }
  if (
    law.covers?.some(
      item => item.trim().length === 0 || item.trim() !== item,
    )
  ) {
    throw new RuleReplayConfigurationError(
      `Law "${law.id}" contains an empty or padded coverage mapping.`,
    );
  }
};

const validateAssertion = (
  lawId: string,
  assertion: Assertion<unknown>,
): void => {
  const validRelation =
    assertion &&
    typeof assertion === 'object' &&
    '__ruleReplayRelation' in assertion &&
    (assertion as { __ruleReplayRelation?: unknown })
      .__ruleReplayRelation === true &&
    'check' in assertion &&
    typeof (assertion as { check?: unknown }).check ===
      'function';
  if (typeof assertion !== 'function' && !validRelation) {
    throw new RuleReplayConfigurationError(
      `Law "${lawId}" requires a must assertion or relation.`,
    );
  }
};

const validateAuthority = (
  lawId: string,
  name: string,
  input: AuthorityInput<unknown>,
): void => {
  if (
    typeof input !== 'function' &&
    (!input ||
      typeof input !== 'object' ||
      typeof input.run !== 'function')
  ) {
    throw new RuleReplayConfigurationError(
      `Authority "${name}" in law "${lawId}" requires a run function.`,
    );
  }
};

const freezeLaw = <TLaw extends {
  tags?: readonly string[];
  covers?: readonly string[];
  tiers?: Readonly<Record<string, unknown>>;
}>(law: TLaw): TLaw =>
  Object.freeze({
    ...law,
    ...(law.tags
      ? { tags: Object.freeze([...law.tags]) }
      : {}),
    ...(law.covers
      ? { covers: Object.freeze([...law.covers]) }
      : {}),
    ...(law.tiers
      ? {
          tiers: Object.freeze(
            Object.fromEntries(
              Object.entries(law.tiers).map(
                ([name, preference]) => [
                  name,
                  preference &&
                  typeof preference === 'object'
                    ? Object.freeze({ ...preference })
                    : preference,
                ],
              ),
            ),
          ),
        }
      : {}),
  }) as TLaw;

export const invariant = <
  TWorld,
  TResult,
  TObservation = TResult,
>(
  definition: Omit<
    InvariantLaw<TWorld, TResult, TObservation>,
    '__ruleReplayLaw' | 'kind'
  >,
): InvariantLaw<TWorld, TResult, TObservation> => {
  validateBase(definition);
  if (typeof definition.run !== 'function') {
    throw new RuleReplayConfigurationError(
      `Invariant "${definition.id}" requires a run function.`,
    );
  }
  validateAssertion(
    definition.id,
    definition.must as Assertion<unknown>,
  );
  const law = freezeLaw({
    ...definition,
    __ruleReplayLaw: true as const,
    kind: 'invariant' as const,
  });
  return registerLaw(law);
};

export const metamorph = <
  TWorld,
  TResult,
  TObservation = TResult,
>(
  definition: Omit<
    MetamorphLaw<TWorld, TResult, TObservation>,
    '__ruleReplayLaw' | 'kind'
  >,
): MetamorphLaw<TWorld, TResult, TObservation> => {
  validateBase(definition);
  if (typeof definition.change !== 'function') {
    const change = definition.change as unknown;
    if (
      !change ||
      typeof change !== 'object' ||
      !('__ruleReplayTransform' in change)
    ) {
      throw new RuleReplayConfigurationError(
        `Metamorph "${definition.id}" requires a change function or named transform.`,
      );
    }
  }
  if (typeof definition.run !== 'function') {
    throw new RuleReplayConfigurationError(
      `Metamorph "${definition.id}" requires a run function.`,
    );
  }
  validateAssertion(
    definition.id,
    definition.must as Assertion<unknown>,
  );
  const law = freezeLaw({
    ...definition,
    __ruleReplayLaw: true as const,
    kind: 'metamorph' as const,
  });
  return registerLaw(law);
};

export const parity = <TWorld, TObservation = unknown>(
  definition: Omit<
    ParityLaw<TWorld, TObservation>,
    '__ruleReplayLaw' | 'kind'
  >,
): ParityLaw<TWorld, TObservation> => {
  validateBase(definition);
  const names = Object.keys(definition.authorities);
  if (names.length < 2) {
    throw new RuleReplayConfigurationError(
      `Parity law "${definition.id}" requires at least two named authorities.`,
    );
  }
  const vague = names.filter(name => /^(expected|actual)$/i.test(name));
  if (vague.length > 0) {
    throw new RuleReplayConfigurationError(
      `Parity law "${definition.id}" must name independent authorities in product language; replace ${vague.join(', ')}.`,
    );
  }
  const invalid = names.filter(
    name => !name.trim() || name.trim() !== name,
  );
  if (invalid.length > 0) {
    throw new RuleReplayConfigurationError(
      `Parity law "${definition.id}" contains an empty or padded authority name.`,
    );
  }
  for (const [name, input] of Object.entries(
    definition.authorities,
  )) {
    validateAuthority(
      definition.id,
      name,
      input as AuthorityInput<unknown>,
    );
  }
  if (
    definition.clone !== undefined &&
    typeof definition.clone !== 'function'
  ) {
    throw new RuleReplayConfigurationError(
      `Parity law "${definition.id}" clone must be a function.`,
    );
  }
  for (const [label, paths] of [
    [
      'normalised',
      definition.comparison?.normalisedPaths,
    ],
    ['omitted', definition.comparison?.omittedPaths],
  ] as const) {
    if (
      paths?.some(
        path => !path.trim() || path.trim() !== path,
      )
    ) {
      throw new RuleReplayConfigurationError(
        `Parity law "${definition.id}" contains an empty or padded ${label} comparison path.`,
      );
    }
    if (paths && new Set(paths).size !== paths.length) {
      throw new RuleReplayConfigurationError(
        `Parity law "${definition.id}" contains duplicate ${label} comparison paths.`,
      );
    }
  }
  validateAssertion(
    definition.id,
    definition.must as Assertion<unknown>,
  );
  const law = freezeLaw({
    ...definition,
    authorities: Object.freeze({ ...definition.authorities }),
    ...(definition.comparison
      ? {
          comparison: Object.freeze({
            normalisedPaths: Object.freeze([
              ...(definition.comparison
                .normalisedPaths ?? []),
            ]),
            omittedPaths: Object.freeze([
              ...(definition.comparison.omittedPaths ??
                []),
            ]),
          }),
        }
      : {}),
    __ruleReplayLaw: true as const,
    kind: 'parity' as const,
  });
  return registerLaw(law);
};

export const atomic = <TWorld, TObservation = unknown>(
  definition: Omit<
    AtomicLaw<TWorld, TObservation>,
    '__ruleReplayLaw' | 'kind'
  >,
): AtomicLaw<TWorld, TObservation> => {
  validateBase(definition);
  if (definition.failAt.length === 0) {
    throw new RuleReplayConfigurationError(
      `Atomic law "${definition.id}" requires at least one named failpoint.`,
    );
  }
  if (new Set(definition.failAt).size !== definition.failAt.length) {
    throw new RuleReplayConfigurationError(
      `Atomic law "${definition.id}" contains duplicate failpoints.`,
    );
  }
  if (
    typeof definition.act !== 'function' ||
    typeof definition.observe !== 'function'
  ) {
    throw new RuleReplayConfigurationError(
      `Atomic law "${definition.id}" requires act and observe functions.`,
    );
  }
  validateAssertion(
    definition.id,
    definition.must as Assertion<unknown>,
  );
  const law = freezeLaw({
    ...definition,
    failAt: Object.freeze([...definition.failAt]),
    __ruleReplayLaw: true as const,
    kind: 'atomic' as const,
  });
  return registerLaw(law);
};

export const race = <TWorld, TObservation = unknown>(
  definition: Omit<
    RaceLaw<TWorld, TObservation>,
    '__ruleReplayLaw' | 'kind'
  >,
): RaceLaw<TWorld, TObservation> => {
  validateBase(definition);
  if (
    typeof definition.contenders.count === 'number' &&
    (!Number.isInteger(definition.contenders.count) ||
      definition.contenders.count < 2)
  ) {
    throw new RuleReplayConfigurationError(
      `Race law "${definition.id}" requires at least two contenders.`,
    );
  }
  if (
    typeof definition.contenders.act !== 'function' ||
    typeof definition.observe !== 'function'
  ) {
    throw new RuleReplayConfigurationError(
      `Race law "${definition.id}" requires contender act and observe functions.`,
    );
  }
  if (
    definition.schedule !== undefined &&
    typeof definition.schedule !== 'function' &&
    definition.schedule.__ruleReplayRaceSchedule !== true
  ) {
    throw new RuleReplayConfigurationError(
      `Race law "${definition.id}" requires a schedule created by raceSchedule().`,
    );
  }
  validateAssertion(
    definition.id,
    definition.must as Assertion<unknown>,
  );
  const law = freezeLaw({
    ...definition,
    contenders: Object.freeze({ ...definition.contenders }),
    __ruleReplayLaw: true as const,
    kind: 'race' as const,
  });
  return registerLaw(law);
};
