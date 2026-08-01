import {
  defineConfig,
  invariant,
  runLaw,
} from '@rulereplay/core';
import {
  createRunReport,
} from '@rulereplay/cli';
import {
  buildTransactionMap,
  type MutationAssuranceCheck,
} from '@rulereplay/agent';
import {
  createFindingViewModel,
} from '@rulereplay/view-model';
import {
  renderFindingHtml,
} from '@rulereplay/viewer';

const law = invariant({
  id: 'consumer.typescript-is-installable',
  given: { installed: true },
  run: world => world.installed,
  must: ({ result }) => {
    if (!result) {
      throw new Error('Tarball consumer was not installed.');
    }
  },
});

const result = await runLaw(law, {
  runs: 1,
  seed: 1,
  cache: false,
  receipts: false,
  config: defineConfig({
    performance: {
      cache: false,
    },
  }),
});
const report = createRunReport([result]);
const failingLaw = invariant({
  id: 'consumer.viewer-renders-findings',
  given: { retained: true },
  run: world => world,
  must: () => {
    throw new Error('Consumer fixture contradiction.');
  },
});
const failed = await runLaw(failingLaw, {
  runs: 1,
  seed: 2,
  cache: false,
  receipts: false,
  config: defineConfig({
    performance: {
      cache: false,
    },
  }),
});
if (!failed.finding) {
  throw new Error('Viewer consumer fixture produced no finding.');
}
const findingModel = createFindingViewModel({
  receipt: failed.finding.receipt,
});
const findingHtml = renderFindingHtml(findingModel);
const transactionMap = await buildTransactionMap({
  repository: process.cwd(),
  files: ['src/index.ts'],
});
const mutation = {
  id: 'consumer-mutation-contract',
  lawId: law.id,
  file: 'src/index.ts',
  find: 'installed: true',
  replace: 'installed: false',
  command: {
    command: 'npm',
    args: ['test'],
  },
} satisfies MutationAssuranceCheck;

if (
  report.status !== 'passed' ||
  report.laws.total !== 1 ||
  !findingHtml.includes('RuleReplay Viewer') ||
  !findingHtml.includes('Consumer fixture contradiction.') ||
  transactionMap.files[0] !== 'src/index.ts' ||
  mutation.lawId !== law.id
) {
  throw new Error('Published declarations or runtime contract drifted.');
}
