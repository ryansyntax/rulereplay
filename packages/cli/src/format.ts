import {
  aggregateRunMetrics,
} from '@rulereplay/core';
import type {
  AnyLaw,
  ComplexityMeasure,
  LawKind,
  LawRunResult,
  RunMetrics,
} from '@rulereplay/core';

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

const KIND_ORDER: readonly LawKind[] = [
  'invariant',
  'metamorph',
  'parity',
  'atomic',
  'race',
];

const kindLabel = (
  kind: LawKind,
  count: number,
): string => {
  const labels: Record<LawKind, string> = {
    invariant: 'invariant',
    metamorph: 'metamorphic law',
    parity: 'parity law',
    atomic: 'atomic law',
    race: 'race law',
  };
  return plural(count, labels[kind]);
};

const tierLabel = (tier: string): string => {
  const labels: Readonly<Record<string, string>> = {
    pure: 'Pure',
    model: 'Model',
    mysql: 'MySQL',
    postgres: 'PostgreSQL',
    route: 'Next.js route',
    worker: 'Worker',
    browser: 'Browser',
  };
  return (
    labels[tier] ??
    tier
      .split(/[-_]/)
      .map(
        part =>
          `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`,
      )
      .join(' ')
  );
};

const complexityLabel = (
  measure: ComplexityMeasure,
): string => {
  const domain = Object.entries(measure.domain)
    .filter(([, count]) => count > 0)
    .slice(0, 4)
    .map(([label, count]) =>
      plural(count, label),
    );
  if (domain.length > 0) return domain.join(' · ');
  const facts = [
    measure.contenderCount > 0
      ? plural(measure.contenderCount, 'contender')
      : undefined,
    measure.eventCount > 0
      ? plural(measure.eventCount, 'event')
      : undefined,
    measure.transformationCount > 0
      ? plural(
          measure.transformationCount,
          'transformation',
        )
      : undefined,
    measure.actionCount > 0
      ? plural(measure.actionCount, 'action')
      : undefined,
    measure.collectionItems > 0
      ? plural(
          measure.collectionItems,
          'collection item',
        )
      : undefined,
  ].filter(
    (value): value is string => value !== undefined,
  );
  return facts.length > 0
    ? facts.join(' · ')
    : plural(measure.objectNodes, 'object node');
};

const findingSummary = (
  result: LawRunResult,
): string | undefined => {
  const receipt = result.finding?.receipt;
  if (!receipt) return undefined;
  const shrink = receipt.evidence.shrink;
  const reduction =
    receipt.shrinkCount > 0 &&
    shrink.originalComplexity &&
    shrink.minimalComplexity
      ? `\n  Reduced from: ${complexityLabel(
          shrink.originalComplexity,
        )}\n  To:           ${complexityLabel(
          shrink.minimalComplexity,
        )}\n  Shrink:       ${
          shrink.attempted === null
            ? `${String(shrink.accepted)} accepted`
            : `${String(
                shrink.attempted,
              )} candidates · ${String(
                shrink.accepted,
              )} accepted`
        }${
          receipt.shrink.durationMs === null
            ? ''
            : ` · ${receipt.shrink.durationMs.toFixed(
                2,
              )} ms`
        }`
      : '';
  return `${receipt.id}: ${receipt.lawId} (${result.tier})\n  ${receipt.error.message}\n  Replay: ${receipt.replay}\n  Open:   npx rulereplay open ${receipt.id}${reduction}`;
};

export interface TierRunReport {
  readonly tier: string;
  readonly label: string;
  readonly laws: {
    readonly passed: number;
    readonly failed: number;
    readonly cached: number;
    readonly skipped: number;
  };
  readonly cases: {
    readonly requested: number;
    readonly executed: number;
    readonly passed: number;
    readonly failed: number;
    readonly cached: number;
  };
  readonly durationMs: number;
  readonly cacheHitRate: number | null;
}

export interface LawResultReport {
  readonly lawId: string;
  readonly kind: LawKind;
  readonly tier: string;
  readonly status: LawRunResult['status'];
  readonly runs: number;
  readonly seed: number;
  readonly durationMs: number;
  readonly metrics: LawRunResult['metrics'];
  readonly finding?: string;
}

export interface RunReport {
  readonly version: 1;
  readonly plan: string | null;
  readonly status: 'passed' | 'failed';
  readonly durationMs: number;
  readonly laws: {
    readonly total: number;
    readonly byKind: Readonly<
      Partial<Record<LawKind, number>>
    >;
  };
  readonly tiers: readonly TierRunReport[];
  readonly results: readonly LawResultReport[];
  readonly cache: RunMetrics['cache'];
  readonly findings: readonly {
    readonly id: string;
    readonly lawId: string;
    readonly tier: string;
    readonly replay: string;
  }[];
  readonly metrics: RunMetrics;
}

export const createRunReport = (
  results: readonly LawRunResult[],
  options: {
    durationMs?: number;
    plan?: string;
  } = {},
): RunReport => {
  const uniqueLaws = new Map(
    results.map(result => [
      result.law.id,
      result.law,
    ]),
  );
  const byKind: Partial<Record<LawKind, number>> = {};
  for (const law of uniqueLaws.values()) {
    byKind[law.kind] = (byKind[law.kind] ?? 0) + 1;
  }
  const metrics = aggregateRunMetrics(results);
  const grouped = new Map<string, LawRunResult[]>();
  for (const result of results) {
    const values = grouped.get(result.tier) ?? [];
    values.push(result);
    grouped.set(result.tier, values);
  }
  const tiers = [...grouped.entries()].map(
    ([tier, tierResults]): TierRunReport => {
      const tierMetrics = aggregateRunMetrics(
        tierResults,
      );
      return {
        tier,
        label: tierLabel(tier),
        laws: {
          passed: tierResults.filter(
            result => result.status === 'passed',
          ).length,
          failed: tierResults.filter(
            result => result.status === 'failed',
          ).length,
          cached: tierResults.filter(
            result => result.status === 'cached',
          ).length,
          skipped: tierResults.filter(
            result => result.status === 'skipped',
          ).length,
        },
        cases: {
          requested: tierMetrics.requestedRuns,
          executed: tierMetrics.executedCases,
          passed: tierMetrics.successfulCases,
          failed: tierResults.filter(
            result => result.status === 'failed',
          ).length,
          cached: tierResults
            .filter(
              result => result.status === 'cached',
            )
            .reduce(
              (total, result) =>
                total + result.metrics.requestedRuns,
              0,
            ),
        },
        durationMs: tierMetrics.totalDurationMs,
        cacheHitRate: tierMetrics.cache.hitRate,
      };
    },
  );
  const findings = results.flatMap(result =>
    result.finding
      ? [
          {
            id: result.finding.receipt.id,
            lawId: result.law.id,
            tier: result.tier,
            replay: result.finding.receipt.replay,
          },
        ]
      : [],
  );
  const resultReports: LawResultReport[] = results.map(
    result => ({
      lawId: result.law.id,
      kind: result.law.kind,
      tier: result.tier,
      status: result.status,
      runs: result.runs,
      seed: result.seed,
      durationMs: result.durationMs,
      metrics: result.metrics,
      ...(result.finding
        ? { finding: result.finding.receipt.id }
        : {}),
    }),
  );
  return {
    version: 1,
    plan: options.plan ?? null,
    status: findings.length > 0 ? 'failed' : 'passed',
    durationMs:
      options.durationMs ?? metrics.totalDurationMs,
    laws: {
      total: uniqueLaws.size,
      byKind: Object.freeze({ ...byKind }),
    },
    tiers: Object.freeze(tiers),
    results: Object.freeze(resultReports),
    cache: metrics.cache,
    findings: Object.freeze(findings),
    metrics,
  };
};

export const formatLawList = (
  laws: readonly AnyLaw[],
): string => {
  if (laws.length === 0) return 'No RuleReplay laws found.';
  const rows = laws.map(law => ({
    kind: law.kind,
    id: law.id,
    tags: law.tags?.join(', ') ?? '',
  }));
  const kindWidth = Math.max(4, ...rows.map(row => row.kind.length));
  const idWidth = Math.max(2, ...rows.map(row => row.id.length));
  return [
    `${'KIND'.padEnd(kindWidth)}  ${'ID'.padEnd(idWidth)}  TAGS`,
    ...rows.map(
      row =>
        `${row.kind.padEnd(kindWidth)}  ${row.id.padEnd(
          idWidth,
        )}  ${row.tags}`,
    ),
  ].join('\n');
};

export const formatRunSummary = (
  results: readonly LawRunResult[],
  options: {
    durationMs?: number;
    plan?: string;
  } = {},
): string => {
  const report = createRunReport(results, options);
  const failedKinds = new Set(
    results
      .filter(result => result.status === 'failed')
      .map(result => result.law.kind),
  );
  const tierWidth = Math.max(
    20,
    ...report.tiers.map(tier => tier.label.length),
  );
  const lines = [
    'RuleReplay',
    '',
    ...(report.plan ? [`Plan: ${report.plan}`, ''] : []),
    `Laws: ${report.laws.total}`,
    ...KIND_ORDER
      .filter(kind => report.laws.byKind[kind])
      .map(
        kind =>
          `${failedKinds.has(kind) ? '✗' : '✓'} ${kindLabel(
            kind,
            report.laws.byKind[kind] ?? 0,
          )}`,
      ),
    '',
    ...report.tiers.map(tier => {
      const detail = [
        tier.cases.passed > 0
          ? `${tier.cases.passed} passed`
          : '',
        tier.cases.failed > 0
          ? `${tier.cases.failed} failed`
          : '',
        tier.cases.cached > 0
          ? `${tier.cases.cached} cached`
          : '',
        tier.laws.skipped > 0
          ? `${tier.laws.skipped} skipped`
          : '',
      ]
        .filter(Boolean)
        .join(', ');
      return `${tier.label.padEnd(tierWidth)} ${detail}`;
    }),
    '',
    `Duration: ${(report.durationMs / 1_000).toFixed(2)}s`,
    `Cache hit rate: ${
      report.cache.hitRate === null
        ? 'n/a'
        : `${(report.cache.hitRate * 100).toFixed(0)}%`
    }`,
    `Findings: ${report.findings.length}`,
  ];
  if (report.findings.length === 0) {
    lines.push('', 'No contradictions found.');
  } else {
    lines.push(
      '',
      ...results.flatMap(result => {
        const summary = findingSummary(result);
        return summary ? [summary] : [];
      }),
    );
  }
  return lines.join('\n');
};

export const formatLawInspection = (law: AnyLaw): string => {
  const details: Record<string, unknown> = {
    id: law.id,
    kind: law.kind,
    description: law.description,
    tags: law.tags ?? [],
    covers: law.covers ?? [],
    tiers: law.tiers ?? {},
  };
  if (law.kind === 'parity') {
    details.authorities = Object.keys(law.authorities);
  }
  if (law.kind === 'atomic') {
    details.failpoints = law.failAt;
  }
  if (law.kind === 'race') {
    details.contenders =
      typeof law.contenders.count === 'number'
        ? law.contenders.count
        : 'generated';
  }
  if (law.kind === 'metamorph') {
    details.transformations =
      typeof law.change === 'object' && 'names' in law.change
        ? law.change.names
        : [law.change.name || 'anonymous transformation'];
  }
  return JSON.stringify(details, null, 2);
};

export const generateLawDocumentation = (
  laws: readonly AnyLaw[],
): string => `# RuleReplay laws

Generated from ${laws.length} executable law${
  laws.length === 1 ? '' : 's'
}.

${laws
  .map(
    law => `## ${law.id}

${law.description ?? 'No description provided.'}

- Kind: \`${law.kind}\`
- Tags: ${law.tags?.map(tag => `\`${tag}\``).join(', ') || 'none'}
- Covers: ${law.covers?.map(item => `\`${item}\``).join(', ') || 'none'}
`,
  )
  .join('\n')}`;
