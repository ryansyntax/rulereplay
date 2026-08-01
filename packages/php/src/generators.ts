import * as fc from 'fast-check';
import type {
  GeneratorDescriptor,
} from '@rulereplay/protocol';

/**
 * Compiles a language-neutral generator tree into fast-check while retaining
 * fast-check's deterministic shrinking and replay paths.
 */
export const compileGenerator = (
  descriptor: GeneratorDescriptor,
): fc.Arbitrary<unknown> => {
  switch (descriptor.type) {
    case 'constant':
      return fc.constant(descriptor.value);
    case 'boolean':
      return fc.boolean();
    case 'integer':
      return fc.integer({
        min: descriptor.min,
        max: descriptor.max,
      });
    case 'float':
      return fc.double({
        min: descriptor.min,
        max: descriptor.max,
        noDefaultInfinity: true,
        noNaN: true,
      });
    case 'string': {
      const unit =
        descriptor.alphabet === undefined
          ? undefined
          : fc.constantFrom(...[...descriptor.alphabet]);
      return fc.string({
        minLength: descriptor.minLength,
        maxLength: descriptor.maxLength,
        ...(unit === undefined ? {} : { unit }),
      });
    }
    case 'uuid':
      return fc.uuid();
    case 'web-url':
      return fc.webUrl();
    case 'array':
      return fc.array(compileGenerator(descriptor.items), {
        minLength: descriptor.minLength,
        maxLength: descriptor.maxLength,
      });
    case 'record':
      return fc.record(
        Object.fromEntries(
          Object.entries(descriptor.fields).map(
            ([name, value]) => [
              name,
              compileGenerator(value),
            ],
          ),
        ),
      );
    case 'tuple':
      return fc.tuple(
        ...descriptor.items.map(compileGenerator),
      );
    case 'one-of':
      return fc.oneof(
        { withCrossShrink: true },
        ...descriptor.variants.map(compileGenerator),
      );
    case 'option': {
      const scale = 1000;
      const nilWeight = Math.max(
        1,
        Math.round((descriptor.frequency ?? 0.25) * scale),
      );
      return fc.oneof(
        { withCrossShrink: true },
        {
          arbitrary: fc.constant(
            Object.hasOwn(descriptor, 'nil')
              ? descriptor.nil
              : null,
          ),
          weight: nilWeight,
        },
        {
          arbitrary: compileGenerator(descriptor.value),
          weight: Math.max(1, scale - nilWeight),
        },
      );
    }
  }
};
