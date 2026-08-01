import {
  RuleReplayConfigurationError,
  RuleReplayLawFailure,
  pure,
  runLaw,
  stableStringify,
} from '@rulereplay/core';
import type {
  AnyLaw,
  RuleReplayConfig,
  RuleReplayConfigInput,
  LawRunResult,
  ReceiptStore,
  RunLawOptions,
  Tier,
} from '@rulereplay/core';
import {
  createFindingViewModel,
} from '@rulereplay/view-model';
import {
  renderFindingHtml,
} from '@rulereplay/viewer';
import { test } from 'vitest';
import type { TestContext } from 'vitest';
import type { Reporter } from 'vitest/reporters';

export interface RuleReplayVitestOptions {
  tier?: Tier;
  runs?: number;
  seed?: number;
  tag?: string;
  id?: string;
  timeout?: number;
  concurrent?: boolean;
  config?: RuleReplayConfig | RuleReplayConfigInput;
  receipts?: ReceiptStore | false;
  cache?: RunLawOptions['cache'];
  attachHtmlReport?: boolean;
  tiers?: Readonly<
    Record<string, Tier | (() => Tier)>
  >;
}

export const lawTestName = (
  law: AnyLaw,
  tier = 'pure',
): string => `RuleReplay · ${law.kind} · ${law.id} · ${tier}`;

export const selectLaws = (
  laws: readonly AnyLaw[],
  options: Pick<RuleReplayVitestOptions, 'tag' | 'id'> = {},
): AnyLaw[] => {
  const environmentId = process.env.RULEREPLAY_LAW;
  const environmentTag = process.env.RULEREPLAY_TAG;
  const id = options.id ?? environmentId;
  const tag = options.tag ?? environmentTag;
  return laws.filter(
    law =>
      (!id || law.id === id) &&
      (!tag || law.tags?.includes(tag)),
  );
};

export type AnnotationContext = Pick<TestContext, 'annotate'>;

const configuredTier = (
  input: Tier | (() => Tier),
  name: string,
): Tier => {
  const tier =
    typeof input === 'function' ? input() : input;
  if (
    !tier ||
    typeof tier !== 'object' ||
    tier.__ruleReplayTier !== true
  ) {
    throw new RuleReplayConfigurationError(
      `Vitest tier "${name}" did not resolve to a RuleReplay tier.`,
    );
  }
  if (tier.name !== name) {
    throw new RuleReplayConfigurationError(
      `Vitest tier "${name}" resolved to tier "${tier.name}".`,
    );
  }
  return tier;
};

export const resolveVitestTier = (
  options: RuleReplayVitestOptions = {},
): Tier => {
  const selected =
    process.env.RULEREPLAY_TIER ?? options.tier?.name ?? 'pure';
  if (options.tier?.name === selected) return options.tier;
  const configured = options.tiers?.[selected];
  if (configured) return configuredTier(configured, selected);
  if (selected === 'pure') {
    return pure({ runs: options.runs });
  }
  throw new RuleReplayConfigurationError(
    `RULEREPLAY_TIER="${selected}" has no configured adapter. Provide options.tier or options.tiers.${selected}; RuleReplay refuses to relabel a pure run.`,
  );
};

export const runRuleReplayLaw = async (
  law: AnyLaw,
  context: AnnotationContext,
  options: RuleReplayVitestOptions = {},
): Promise<LawRunResult> => {
  const tier = resolveVitestTier(options);
  const result = await runLaw(law, {
    tier,
    ...(options.runs === undefined
      ? {}
      : { runs: options.runs }),
    ...(options.seed === undefined
      ? {}
      : { seed: options.seed }),
    ...(options.config ? { config: options.config } : {}),
    ...(options.receipts === undefined
      ? {}
      : { receipts: options.receipts }),
    ...(options.cache === undefined
      ? {}
      : { cache: options.cache }),
  });
  if (result.finding) {
    await context.annotate(
      `RuleReplay finding ${result.finding.receipt.id}`,
      'rulereplay-finding',
      {
        body: stableStringify(result.finding.receipt, 2),
        contentType: 'application/json',
      },
    );
    if (options.attachHtmlReport !== false) {
      const model = createFindingViewModel({
        receipt: result.finding.receipt,
      });
      await context.annotate(
        `RuleReplay visual report ${result.finding.receipt.id}`,
        'rulereplay-report',
        {
          body: renderFindingHtml(model, {
            mode: 'static',
          }),
          contentType: 'text/html',
        },
      );
    }
    if (result.finding.directory) {
      await context.annotate(
        `Repair packet: ${result.finding.directory}`,
        'rulereplay-repair-packet',
      );
    }
  }
  if (result.status === 'cached') {
    await context.annotate(
      `RuleReplay cache hit for ${law.id}`,
      'rulereplay-cache',
    );
  }
  if (result.status === 'failed' && result.finding) {
    throw new RuleReplayLawFailure(result.finding.receipt);
  }
  return result;
};

export const registerRuleReplay = (
  laws: readonly AnyLaw[],
  options: RuleReplayVitestOptions = {},
): void => {
  const tierName =
    process.env.RULEREPLAY_TIER ?? options.tier?.name ?? 'pure';
  const selected = selectLaws(laws, options);
  for (const law of selected) {
    const name = lawTestName(law, tierName);
    const testFunction =
      options.concurrent && tierName === 'pure'
        ? test.concurrent
        : test;
    testFunction(
      name,
      async context => {
        await runRuleReplayLaw(law, context, options);
      },
      options.timeout,
    );
  }
};

export const rulereplay = registerRuleReplay;

type ReporterTestCase = Parameters<
  NonNullable<Reporter['onTestCaseResult']>
>[0];

export class RuleReplayReporter implements Reporter {
  private passed = 0;
  private failed = 0;
  private skipped = 0;
  private cached = 0;
  private readonly kinds = new Map<string, number>();

  onTestRunStart(): void {
    this.passed = 0;
    this.failed = 0;
    this.skipped = 0;
    this.cached = 0;
    this.kinds.clear();
  }

  onTestCaseResult(testCase: ReporterTestCase): void {
    if (!testCase.name.startsWith('RuleReplay · ')) return;
    const [, kind] = testCase.name.split(' · ');
    if (kind) this.kinds.set(kind, (this.kinds.get(kind) ?? 0) + 1);
    const state = testCase.result().state;
    if (state === 'passed') this.passed += 1;
    if (state === 'failed') this.failed += 1;
    if (state === 'skipped') this.skipped += 1;
    if (
      testCase
        .annotations()
        .some(annotation =>
          annotation.message.toLowerCase().includes('cache'),
        )
    ) {
      this.cached += 1;
    }
  }

  onTestRunEnd(): void {
    const total = this.passed + this.failed + this.skipped;
    if (total === 0) return;
    const kindSummary = [...this.kinds.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([kind, count]) => `${count} ${kind}`)
      .join(', ');
    process.stdout.write(
      `\nRuleReplay: ${this.passed} passed, ${this.failed} failed, ${this.skipped} skipped${
        this.cached > 0 ? `, ${this.cached} cached` : ''
      } (${kindSummary})\n`,
    );
  }
}

export default RuleReplayReporter;
