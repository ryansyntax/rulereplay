import {
  invariant,
} from '@rulereplay/core';
import {
  registerRuleReplay,
} from '@rulereplay/vitest';

const law = invariant({
  id: 'consumer.vitest-registers-laws',
  given: true,
  run: value => value,
  must: ({ result }) => {
    if (!result) {
      throw new Error('Vitest consumer law failed.');
    }
  },
});

registerRuleReplay([law], {
  runs: 1,
  cache: false,
  receipts: false,
});
