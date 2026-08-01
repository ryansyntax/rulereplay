import {
  compileGenerator,
  loadPhpProject,
  PhpProtocolError,
} from '@rulereplay/php';
import {
  decodeProtocolValue,
  encodeProtocolValue,
} from '@rulereplay/protocol';

const arbitrary = compileGenerator({
  type: 'record',
  fields: {
    slug: {
      type: 'string',
      minLength: 1,
      maxLength: 8,
      alphabet: 'abc123',
    },
  },
});
const roundTrip = decodeProtocolValue(
  encodeProtocolValue({
    count: 9_007_199_254_740_993n,
    bytes: new Uint8Array([0, 255]),
  }),
) as {
  count: bigint;
  bytes: Uint8Array;
};

if (
  typeof arbitrary.generate !== 'function' ||
  typeof loadPhpProject !== 'function' ||
  !(new PhpProtocolError('boundary') instanceof Error) ||
  roundTrip.count !== 9_007_199_254_740_993n ||
  roundTrip.bytes[1] !== 255
) {
  throw new Error(
    'Published PHP bridge declarations or runtime contract drifted.',
  );
}
