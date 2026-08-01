import type {
  Awaitable,
  RunContext,
  Transform,
} from './types.js';

export const transform = <T>(
  name: string,
  apply: (
    value: T,
    context: RunContext,
  ) => Awaitable<T>,
): Transform<T> => {
  if (!name.trim()) {
    throw new TypeError('A RuleReplay transform requires a visible name.');
  }
  if (typeof apply !== 'function') {
    throw new TypeError(
      `RuleReplay transform "${name}" requires an apply function.`,
    );
  }
  return Object.freeze({
    __ruleReplayTransform: true as const,
    name,
    names: Object.freeze([name]),
    fingerprint: {
      name,
      apply: String(apply),
    },
    apply,
  });
};

export const pipe = <T>(
  ...transforms: readonly Transform<T>[]
): Transform<T> => {
  if (transforms.length === 0) {
    throw new TypeError(
      'RuleReplay pipe requires at least one named transform.',
    );
  }
  if (
    transforms.some(
      item =>
        !item ||
        item.__ruleReplayTransform !== true ||
        typeof item.apply !== 'function',
    )
  ) {
    throw new TypeError(
      'RuleReplay pipe accepts only named RuleReplay transforms.',
    );
  }
  return Object.freeze({
    __ruleReplayTransform: true as const,
    name: transforms.map(item => item.name).join(' → '),
    names: Object.freeze(
      transforms.flatMap(item => [...item.names]),
    ),
    fingerprint: transforms.map(item => ({
      name: item.name,
      names: [...item.names],
      fingerprint: item.fingerprint,
      apply: String(item.apply),
    })),
    async apply(
      value: T,
      context: RunContext,
    ): Promise<T> {
      let output = value;
      for (const item of transforms) {
        output = await item.apply(output, context);
      }
      return output;
    },
  });
};
