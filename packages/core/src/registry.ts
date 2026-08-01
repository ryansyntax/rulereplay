import { RuleReplayConfigurationError } from './errors.js';
import type { AnyLaw, LawKind } from './types.js';

const laws = new Map<string, AnyLaw>();

export const registerLaw = <TLaw extends AnyLaw>(law: TLaw): TLaw => {
  const current = laws.get(law.id);
  if (current && current !== law) {
    throw new RuleReplayConfigurationError(
      `A RuleReplay law with id "${law.id}" is already registered.`,
    );
  }
  laws.set(law.id, law);
  return law;
};

export const getRegisteredLaws = (
  filters: {
    kind?: LawKind;
    tag?: string;
    id?: string;
  } = {},
): AnyLaw[] =>
  [...laws.values()].filter(
    law =>
      (!filters.kind || law.kind === filters.kind) &&
      (!filters.tag || law.tags?.includes(filters.tag)) &&
      (!filters.id || law.id === filters.id),
  );

export const getRegisteredLaw = (id: string): AnyLaw | undefined =>
  laws.get(id);

export const clearRegistry = (): void => {
  laws.clear();
};
