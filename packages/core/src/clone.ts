import { RuleReplayConfigurationError } from './errors.js';

export const cloneWorld = <T>(value: T): T => {
  try {
    return structuredClone(value);
  } catch (error) {
    throw new RuleReplayConfigurationError(
      'The generated world is not structured-cloneable. Provide an explicit clone or reset function for this law.',
      { cause: error },
    );
  }
};
