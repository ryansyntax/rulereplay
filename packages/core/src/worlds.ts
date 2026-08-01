import * as fc from 'fast-check';
import type {
  WorldDisplayField,
} from './types.js';

export type WorldField<T> = T | fc.Arbitrary<T>;

const displayMetadata = new WeakMap<
  object,
  readonly WorldDisplayField[]
>();

const displayWord = (
  value: string,
  field: string,
): string => {
  if (!value.trim() || value.trim() !== value) {
    throw new TypeError(
      `collection display ${field} must be visible and unpadded.`,
    );
  }
  return value;
};

const retainDisplayMetadata = <T>(
  arbitrary: fc.Arbitrary<T>,
  fields: readonly WorldDisplayField[],
): fc.Arbitrary<T> => {
  if (fields.length > 0) {
    displayMetadata.set(arbitrary, Object.freeze([...fields]));
  }
  return arbitrary;
};

export const worldDisplayFields = (
  arbitrary: unknown,
): readonly WorldDisplayField[] =>
  arbitrary !== null &&
  typeof arbitrary === 'object'
    ? displayMetadata.get(arbitrary) ?? []
    : [];

const isArbitrary = (value: unknown): value is fc.Arbitrary<unknown> =>
  value !== null &&
  typeof value === 'object' &&
  'generate' in value &&
  'canShrinkWithoutContext' in value;

export const between = (
  minimum: number,
  maximum: number,
): fc.Arbitrary<number> => {
  if (
    !Number.isInteger(minimum) ||
    !Number.isInteger(maximum) ||
    minimum > maximum
  ) {
    throw new TypeError(
      `between requires an integer range; received ${minimum}..${maximum}.`,
    );
  }
  return fc.integer({ min: minimum, max: maximum });
};

export function sometimes<T>(
  arbitrary: fc.Arbitrary<T>,
  options: {
    otherwise?: T;
    frequency?: number;
  },
): fc.Arbitrary<T>;
export function sometimes(
  options?: {
    frequency?: number;
  },
): fc.Arbitrary<boolean>;
export function sometimes<T>(
  arbitraryOrOptions?:
    | fc.Arbitrary<T>
    | { frequency?: number },
  options: {
    otherwise?: T;
    frequency?: number;
  } = {},
): fc.Arbitrary<T | boolean> {
  const arbitrary = isArbitrary(arbitraryOrOptions)
    ? arbitraryOrOptions
    : fc.constant(true);
  const settings = isArbitrary(arbitraryOrOptions)
    ? options
    : arbitraryOrOptions ?? {};
  const frequency = settings.frequency ?? 0.25;
  if (frequency <= 0 || frequency >= 1) {
    throw new TypeError(
      'sometimes frequency must be greater than 0 and less than 1.',
    );
  }
  const scale = 100;
  const positive = Math.max(1, Math.round(frequency * scale));
  const negative = Math.max(1, scale - positive);
  const otherwise =
    'otherwise' in settings
      ? settings.otherwise
      : false;
  return fc.oneof(
    { withCrossShrink: true },
    { arbitrary, weight: positive },
    {
      arbitrary: fc.constant(otherwise as T | boolean),
      weight: negative,
    },
  );
}

type WorldShape = Record<string, unknown>;
type InferWorld<TShape extends WorldShape> = {
  [K in keyof TShape]: TShape[K] extends fc.Arbitrary<infer TValue>
    ? TValue
    : TShape[K];
};

export const generatedWorld = <TShape extends WorldShape>(
  shape: TShape,
): fc.Arbitrary<InferWorld<TShape>> => {
  const arbitraries = Object.fromEntries(
    Object.entries(shape).map(([key, value]) => [
      key,
      isArbitrary(value) ? value : fc.constant(value),
    ]),
  ) as {
    [K in keyof TShape]: fc.Arbitrary<InferWorld<TShape>[K]>;
  };
  const arbitrary = fc.record(
    arbitraries as Record<string, fc.Arbitrary<unknown>>,
  ) as fc.Arbitrary<InferWorld<TShape>>;
  const fields = Object.entries(shape).flatMap(
    ([key, value]) =>
      worldDisplayFields(value).map(field => ({
        ...field,
        path: field.path ? `${key}.${field.path}` : key,
      })),
  );
  return retainDisplayMetadata(arbitrary, fields);
};

export const collection = <T>(
  arbitrary: fc.Arbitrary<T>,
  options: {
    count?: number | fc.Arbitrary<number>;
    min?: number;
    max?: number;
    uniqueBy?: (item: T) => unknown;
    display?: {
      singular: string;
      plural: string;
    };
  } = {},
): fc.Arbitrary<T[]> => {
  const minimum = options.min ?? 0;
  const maximum = options.max ?? Math.max(minimum, 10);
  if (
    !Number.isInteger(minimum) ||
    !Number.isInteger(maximum) ||
    minimum < 0 ||
    maximum < minimum
  ) {
    throw new TypeError(
      `collection requires a valid integer length range; received ${minimum}..${maximum}.`,
    );
  }
  const build = (count: number): fc.Arbitrary<T[]> => {
    if (!Number.isInteger(count) || count < 0) {
      throw new TypeError(
        `collection count must be a non-negative integer; received ${count}.`,
      );
    }
    if (options.uniqueBy) {
      return fc.uniqueArray(arbitrary, {
        minLength: count,
        maxLength: count,
        selector: options.uniqueBy,
      });
    }
    return fc.array(arbitrary, {
      minLength: count,
      maxLength: count,
    });
  };
  const output =
    typeof options.count === 'number'
      ? build(options.count)
      : options.count
        ? options.count.chain(build)
        : options.uniqueBy
          ? fc.uniqueArray(arbitrary, {
              minLength: minimum,
              maxLength: maximum,
              selector: options.uniqueBy,
            })
          : fc.array(arbitrary, {
              minLength: minimum,
              maxLength: maximum,
            });
  if (!options.display) return output;
  return retainDisplayMetadata(output, [
    {
      path: '',
      singular: displayWord(
        options.display.singular,
        'singular label',
      ),
      plural: displayWord(
        options.display.plural,
        'plural label',
      ),
    },
  ]);
};

export interface WeightedScenario<T> {
  arbitrary: fc.Arbitrary<T>;
  weight: number;
  risk?: string;
}

export const riskWeighted = <T>(
  ...scenarios: readonly WeightedScenario<T>[]
): fc.Arbitrary<T> => {
  if (scenarios.length === 0) {
    throw new TypeError(
      'riskWeighted requires at least one generated scenario.',
    );
  }
  if (
    scenarios.some(
      scenario =>
        !Number.isInteger(scenario.weight) ||
        scenario.weight < 1,
    )
  ) {
    throw new TypeError(
      'riskWeighted scenario weights must be positive integers.',
    );
  }
  return fc.oneof(
    { withCrossShrink: true },
    ...scenarios.map(({ arbitrary, weight }) => ({
      arbitrary,
      weight,
    })),
  );
};

export const generatedHistory = <TState, TEvent>(
  initial: TState,
  event: fc.Arbitrary<TEvent>,
  apply: (state: TState, event: TEvent) => TState,
  options: {
    minSteps?: number;
    maxSteps?: number;
  } = {},
): fc.Arbitrary<{
  initial: TState;
  events: TEvent[];
  states: TState[];
  current: TState;
}> => {
  const minimum = options.minSteps ?? 0;
  const maximum = options.maxSteps ?? 12;
  if (
    !Number.isInteger(minimum) ||
    !Number.isInteger(maximum) ||
    minimum < 0 ||
    maximum < minimum
  ) {
    throw new TypeError(
      `generatedHistory requires a valid step range; received ${minimum}..${maximum}.`,
    );
  }
  return fc
    .array(event, {
      minLength: minimum,
      maxLength: maximum,
    })
    .map(events => {
      const states: TState[] = [structuredClone(initial)];
      let current = structuredClone(initial);
      for (const item of events) {
        current = apply(current, item);
        states.push(structuredClone(current));
      }
      return {
        initial: structuredClone(initial),
        events,
        states,
        current,
      };
    });
};
