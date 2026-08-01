import {
  clearRegistry,
  invariant,
} from '@rulereplay/core';
import { registerRuleReplay } from '@rulereplay/vitest';

clearRegistry();

registerRuleReplay(
  [
    invariant({
      id: 'vitest.registration-runs-real-law',
      given: 21,
      run: value => value * 2,
      must: ({ result }) => {
        if (result !== 42) throw new Error('wrong answer');
      },
    }),
  ],
  {
    runs: 1,
    seed: 1,
    receipts: false,
    cache: false,
  },
);
