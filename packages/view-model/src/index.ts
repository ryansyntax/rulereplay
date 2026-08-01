import {
  CURRENT_RECEIPT_VERSION,
  replayResultMatches,
  replaySuccessFingerprint,
  replaySuccessMatches,
  semanticDiff,
  stableStringify,
} from '@rulereplay/core';
import type {
  Receipt,
  SemanticChange,
} from '@rulereplay/core';
import {
  createLawVisual,
  visualActors,
  visualOrdering,
} from './law-visuals.js';
import type {
  ComplexityMeasure,
  EvidenceEntryView,
  FindingViewModel,
  FindingViewModelInput,
  IntegrityFileView,
  IntegrityView,
  LoadedEvidenceFile,
  ReplayView,
  RepairComparisonView,
  ShrinkAttemptView,
  ShrinkStepView,
  ShrinkView,
  TierEvidenceEntryView,
} from './types.js';
import {
  collectRedactedPaths,
  humanLabel,
  measureComplexity,
  mergeComplexity,
  summarizeReduction,
  valueText,
  valuesEqual,
  worldItems,
} from './value.js';

export {
  createProjectViewModel,
} from './project.js';

export type {
  AtomicEffectView,
  AtomicProbeView,
  AtomicProviderOutcomeView,
  AtomicVisualView,
  AuthorityGroupView,
  AuthorityObservationView,
  BundleEvidenceInput,
  CompatibilityView,
  ComplexityMeasure,
  EffectState,
  EvidenceEntryView,
  EvidenceStatus,
  EvidenceView,
  FailureIdentityEvidence,
  FindingIdentityView,
  FindingViewModel,
  FindingViewModelInput,
  IntegrityFileView,
  IntegrityView,
  InvariantVisualView,
  LawVisualView,
  LoadedArtifactEvidence,
  LoadedEvidenceFile,
  MetamorphVisualView,
  MinimalProofView,
  ParityVisualView,
  ProjectFindingIssueView,
  ProjectFindingView,
  ProjectLawHistoryView,
  ProjectRunSummaryView,
  ProjectRecurringFailureView,
  ProjectViewModel,
  RaceEventView,
  RaceVisualView,
  RedactionView,
  ReplayEvidenceInput,
  ReplayView,
  RepairComparisonView,
  RuleView,
  ShrinkAttemptEvidence,
  ShrinkAttemptView,
  ShrinkStepView,
  ShrinkView,
  SourceLocationEvidence,
  StateTransitionEvidence,
  TierEvidenceEntryView,
  TierEvidenceView,
  VerdictView,
  VisualEvidenceMetadata,
  WhatBrokeView,
  WorldItemView,
} from './types.js';

const lawKindLabel = (kind: Receipt['lawKind']): string =>
  `${humanLabel(kind)} law`;

const tierLabel = (tier: string): string =>
  tier === 'postgres'
    ? 'PostgreSQL'
    : tier === 'mysql'
      ? 'MySQL'
    : tier === 'browser'
      ? 'Browser'
      : humanLabel(tier);

const expectedFileValue = (
  receipt: Receipt,
  name: 'world' | 'observations' | 'history',
): unknown => receipt[name];

const integrityFile = (
  receipt: Receipt,
  name: 'world' | 'observations' | 'history',
  file: LoadedEvidenceFile,
): IntegrityFileView => {
  if (file.status === 'missing') {
    return {
      name: `${name}.json`,
      path: file.path,
      status: 'missing',
      detail: 'The receipt references this evidence, but the file is missing.',
    };
  }
  if (file.status === 'invalid') {
    return {
      name: `${name}.json`,
      path: file.path,
      status: 'invalid',
      detail: file.error,
    };
  }
  const matches = valuesEqual(
    file.value,
    expectedFileValue(receipt, name),
  );
  return {
    name: `${name}.json`,
    path: file.path,
    status: matches ? 'matched' : 'modified',
    detail: matches
      ? 'The sidecar content matches the validated receipt.'
      : 'The sidecar content does not match the validated receipt.',
  };
};

const replayView = (
  input: FindingViewModelInput,
): ReplayView => {
  const { receipt, replay } = input;
  if (!replay || replay.status === 'missing') {
    return {
      status: 'not-replayed',
      label: 'Not replayed',
      detail:
        'No receipt-bound replay attempt was recorded for this finding.',
      environmentDifferences: [],
    };
  }
  if (replay.status === 'invalid') {
    return {
      status: 'invalid-evidence',
      label: 'Replay evidence invalid',
      detail: replay.error,
      environmentDifferences: [],
    };
  }
  if ('outcome' in replay.value) {
    if (!replayResultMatches(receipt, replay.value)) {
      return {
        status: 'receipt-modified',
        label: 'Receipt modified',
        detail:
          'The replay result is not bound to the current receipt content.',
        replayedAt: replay.value.replayedAt,
        environmentDifferences: [],
      };
    }
    const differences =
      replay.value.environment.differences;
    const semantic = replay.value.outcome;
    const presentation = {
      reproduced: {
        status: 'reproduced' as const,
        label: 'Reproduced',
        detail:
          'The exact receipt world and schedule produced the same recorded failure identity.',
      },
      'passed-after-repair': {
        status: 'passed-after-repair' as const,
        label: 'Passed on replay',
        detail:
          'The exact original counterexample no longer violates the law.',
      },
      'failed-differently': {
        status: 'failed-differently' as const,
        label: 'Failed differently',
        detail:
          'Replay failed, but not with the original recorded failure identity. This is neither reproduction nor repair verification.',
      },
      'execution-error': {
        status: 'failed-differently' as const,
        label: 'Replay execution failed',
        detail:
          'Replay ended before RuleReplay could classify the original law outcome.',
      },
    }[semantic];
    if (differences.length > 0) {
      return {
        status: 'environment-mismatch',
        label: 'Environment mismatch',
        detail: `${presentation.detail} The recorded and replay environments differ.`,
        replayedAt: replay.value.replayedAt,
        semanticOutcome: semantic,
        environmentDifferences: differences,
      };
    }
    return {
      ...presentation,
      replayedAt: replay.value.replayedAt,
      semanticOutcome: semantic,
      environmentDifferences: [],
    };
  }
  if (!replaySuccessMatches(receipt, replay.value)) {
    return {
      status: 'receipt-modified',
      label: 'Receipt modified',
      detail:
        'The replay evidence is not bound to the current receipt content.',
      replayedAt: replay.value.replayedAt,
      environmentDifferences: [],
    };
  }
  const differences: string[] = [];
  const current = input.currentEnvironment;
  if (current) {
    if (current.node !== replay.value.runtime.node) {
      differences.push(
        `Replay Node ${replay.value.runtime.node}; current Node ${current.node}.`,
      );
    }
    if (
      current.ruleReplayVersion !==
      replay.value.runtime.ruleReplayVersion
    ) {
      differences.push(
        `Replay RuleReplay ${replay.value.runtime.ruleReplayVersion}; current RuleReplay ${current.ruleReplayVersion}.`,
      );
    }
  }
  return {
    status: 'passed-after-repair',
    label: 'Passed on replay',
    detail:
      'The exact original world and replay path no longer violate the law. The evidence is bound to this receipt hash.',
    replayedAt: replay.value.replayedAt,
    environmentDifferences: differences,
  };
};

const repairComparison = (
  input: FindingViewModelInput,
): RepairComparisonView => {
  const replay = input.replay;
  if (
    !replay ||
    replay.status !== 'present' ||
    !('outcome' in replay.value) ||
    !replayResultMatches(input.receipt, replay.value)
  ) {
    return {
      status: 'unavailable',
      label: 'No repair comparison',
      detail:
        'Run the exact receipt replay to compare the original contradiction with current behaviour.',
      differences: [],
    };
  }
  const result = replay.value;
  const differences = semanticDiff(
    result.original.observations,
    result.observed.observations,
  );
  const common = {
    originalObservation: result.original.observations,
    currentObservation: result.observed.observations,
    differences,
    originalError: result.original.error.message,
    ...(result.observed.error
      ? { currentError: result.observed.error.message }
      : {}),
  };
  if (result.outcome === 'passed-after-repair') {
    return {
      status: 'fixed',
      label: 'Exact counterexample passes',
      detail:
        'Current code passed the law using the exact original world and replay path.',
      ...common,
    };
  }
  if (result.outcome === 'reproduced') {
    return {
      status: 'reproduced',
      label: 'Original failure reproduced',
      detail:
        'Current code produced the same structured failure identity.',
      ...common,
    };
  }
  return {
    status: 'failed-differently',
    label: 'Different replay failure',
    detail:
      'Current code failed before or outside the original structured contradiction.',
    ...common,
  };
};

const integrityView = (
  input: FindingViewModelInput,
  replay: ReplayView,
): IntegrityView => {
  const files: IntegrityFileView[] = [];
  for (const name of [
    'world',
    'observations',
    'history',
  ] as const) {
    const file = input.files?.[name];
    if (file) files.push(integrityFile(input.receipt, name, file));
  }
  const hasModified = files.some(file =>
    ['modified', 'invalid'].includes(file.status),
  );
  const hasMissing = files.some(file => file.status === 'missing');
  const allBundleFilesMatch =
    files.length === 3 &&
    files.every(file => file.status === 'matched');
  const fingerprint = replaySuccessFingerprint(input.receipt);
  const bundleFailed =
    input.bundle?.status === 'invalid' ||
    (input.bundle?.status === 'present' &&
      !input.bundle.verification.matches);
  const bundleMissing =
    input.bundle?.status === 'missing';
  const bundleVerified =
    input.bundle?.status === 'present' &&
    input.bundle.verification.matches;
  let status: IntegrityView['status'];
  let label: string;
  let detail: string;
  if (
    hasModified ||
    bundleFailed ||
    replay.status === 'receipt-modified'
  ) {
    status = 'failed';
    label = 'Receipt integrity failed';
    detail =
      'Recorded evidence no longer agrees with the current finding content.';
  } else if (
    replay.status === 'invalid-evidence' ||
    bundleMissing ||
    hasMissing
  ) {
    status = 'incomplete';
    label = 'Evidence incomplete';
    detail =
      'Some associated evidence is missing or invalid. Available facts remain visible.';
  } else if (
    bundleVerified ||
    ![
      'not-replayed',
      'receipt-modified',
      'invalid-evidence',
    ].includes(replay.status)
  ) {
    status = 'verified';
    label = 'Receipt verified';
    detail =
      bundleVerified
        ? 'The receipt and sidecar bytes match the private bundle manifest recorded with this finding.'
        : 'The receipt fingerprint matches receipt-bound replay evidence.';
  } else if (allBundleFilesMatch) {
    status = 'bundle-matched';
    label = 'Bundle consistent';
    detail =
      'Sidecar evidence matches the receipt. No independent receipt fingerprint was recorded.';
  } else {
    status = 'unverified';
    label = 'Origin not attested';
    detail =
      'A fingerprint was computed for this receipt, but no matching replay evidence is available.';
  }
  const rawReceiptVersion =
    input.rawReceiptVersion ?? input.receipt.receiptVersion;
  return {
    status,
    label,
    detail,
    receiptFingerprint: fingerprint,
    receiptVersion: input.receipt.receiptVersion,
    rawReceiptVersion,
    migratedInMemory:
      rawReceiptVersion !== input.receipt.receiptVersion,
    files,
  };
};

const visualEvidenceFor = (
  input: FindingViewModelInput,
): NonNullable<FindingViewModelInput['visualEvidence']> => {
  const recorded = input.receipt.evidence;
  const supplied = input.visualEvidence;
  const failureIdentity =
    supplied?.failureIdentity ??
    recorded.failureIdentity;
  return {
    ...supplied,
    ...(failureIdentity
      ? { failureIdentity }
      : {}),
    sourceLocations:
      supplied?.sourceLocations ??
      recorded.sourceLocations,
    stateTransitions:
      supplied?.stateTransitions ??
      recorded.stateTransitions,
    shrinkSummary: {
      ...(recorded.shrink.attempted === null
        ? {}
        : { attempted: recorded.shrink.attempted }),
      accepted: recorded.shrink.accepted,
      ...(input.receipt.shrink.durationMs === null
        ? {}
        : {
            durationMs:
              input.receipt.shrink.durationMs,
          }),
      ...(recorded.shrink.originalComplexity
        ? {
            originalComplexity:
              recorded.shrink.originalComplexity,
          }
        : {}),
      ...(recorded.shrink.minimalComplexity
        ? {
            minimalComplexity:
              recorded.shrink.minimalComplexity,
          }
        : {}),
      ...supplied?.shrinkSummary,
    },
    domainComplexity: {
      ...(recorded.shrink.originalComplexity
        ? {
            original:
              recorded.shrink.originalComplexity.domain,
          }
        : {}),
      ...(recorded.shrink.minimalComplexity
        ? {
            minimal:
              recorded.shrink.minimalComplexity.domain,
          }
        : {}),
      ...supplied?.domainComplexity,
    },
  };
};

const complexityForStep = (
  world: unknown,
  input: FindingViewModelInput,
  position: 'original' | 'minimal',
): ComplexityMeasure => {
  const visualEvidence = visualEvidenceFor(input);
  const supplied =
    position === 'original'
      ? visualEvidence.shrinkSummary
          ?.originalComplexity
      : visualEvidence.shrinkSummary
          ?.minimalComplexity;
  const domain =
    position === 'original'
      ? visualEvidence.domainComplexity?.original
      : visualEvidence.domainComplexity?.minimal;
  return mergeComplexity(
    measureComplexity(world, {
      eventCount: input.receipt.history.length,
      transformationCount:
        input.receipt.transformations?.length ?? 0,
      domain,
    }),
    supplied,
    domain,
  );
};

const stepFingerprint = (
  step: {
    readonly index: number;
    readonly path: string | null;
    readonly world: unknown;
  },
): string =>
  stableStringify([step.index, step.path, step.world]);

const shrinkView = (
  input: FindingViewModelInput,
): ShrinkView => {
  const visualEvidence = visualEvidenceFor(input);
  const provenance = input.receipt.shrink;
  const rawSteps = [
    ...(provenance.initial ? [provenance.initial] : []),
    ...provenance.accepted,
    provenance.final,
  ];
  const seen = new Set<string>();
  const uniqueSteps = rawSteps.filter(step => {
    const fingerprint = stepFingerprint(step);
    if (seen.has(fingerprint)) return false;
    seen.add(fingerprint);
    return true;
  });
  const fallbackWorld = provenance.final.world;
  const originalWorld =
    provenance.initial?.world ?? fallbackWorld;
  let previous: unknown;
  const steps: ShrinkStepView[] = uniqueSteps.map(
    (step, index) => {
      const changes =
        index === 0
          ? []
          : semanticDiff(previous, step.world);
      previous = step.world;
      return {
        index: step.index,
        path: step.path,
        label:
          index === 0
            ? 'Original failure'
            : index === uniqueSteps.length - 1
              ? 'Minimal counterexample'
              : `Accepted reduction ${String(index)}`,
        summary:
          index === 0
            ? 'Recorded failing world'
            : summarizeReduction(changes),
        world: step.world,
        complexity: measureComplexity(step.world),
        changeFromPrevious: changes,
      };
    },
  );
  if (steps.length === 0) {
    steps.push({
      index: 0,
      path: provenance.path,
      label: 'Minimal counterexample',
      summary: 'Recorded failing world',
      world: fallbackWorld,
      complexity: measureComplexity(fallbackWorld),
      changeFromPrevious: [],
    });
  }
  const finalWorld = provenance.final.world;
  const removed = semanticDiff(originalWorld, finalWorld).map(
    change => ({
      path: change.path,
      value:
        change.kind === 'added'
          ? change.after
          : change.before,
      kind: change.kind,
    }),
  );
  const failureIdentity =
    visualEvidence.failureIdentity;
  const identity =
    failureIdentity?.lawId === input.receipt.lawId
      ? {
          status: 'recorded' as const,
          value: failureIdentity,
          message:
            'Accepted reductions retained the recorded failure identity.',
        }
      : {
        status: 'unavailable' as const,
        message:
            'This migrated receipt does not record a structured failure identity, so the viewer cannot claim that every shrink failed for the same reason.',
        };
  const attemptHistory: ShrinkAttemptView[] =
    input.receipt.evidence.shrink.attempts.map(
      attempt => {
        const presentation = {
          accepted: {
            label: 'Accepted reduction',
            detail:
              'The candidate retained the same structured failure identity.',
          },
          'no-violation': {
            label: 'Rejected: law passed',
            detail:
              'The candidate no longer produced the recorded contradiction.',
          },
          'different-failure': {
            label: 'Rejected: different failure',
            detail:
              'The candidate failed with a different structured identity.',
          },
        }[attempt.outcome];
        return {
          index: attempt.index,
          outcome: attempt.outcome,
          label: presentation.label,
          detail: presentation.detail,
          world: attempt.world,
          ...(attempt.failureIdentity
            ? {
                failureIdentity:
                  attempt.failureIdentity,
              }
            : {}),
        };
      },
    );
  return {
    source: provenance.source,
    complete: provenance.complete,
    ...(visualEvidence.shrinkSummary?.attempted ===
    undefined
      ? {}
      : {
          attempts:
            visualEvidence.shrinkSummary.attempted,
        }),
    accepted:
      visualEvidence.shrinkSummary?.accepted ??
      provenance.accepted.length,
    ...((visualEvidence.shrinkSummary?.durationMs ??
      provenance.durationMs) === null
      ? {}
      : {
          durationMs:
            visualEvidence.shrinkSummary?.durationMs ??
            provenance.durationMs ??
            undefined,
        }),
    original: complexityForStep(
      originalWorld,
      input,
      'original',
    ),
    minimal: complexityForStep(
      finalWorld,
      input,
      'minimal',
    ),
    steps,
    attemptHistory,
    removed,
    identity,
  };
};

const tierEvidence = (
  receipt: Receipt,
): {
  readonly entries: readonly TierEvidenceEntryView[];
  readonly path: readonly string[];
  readonly caveat: string;
} => {
  const standard = [
    'pure',
    'model',
    'postgres',
    'mysql',
    'route',
    'worker',
    'browser',
  ];
  const recorded = new Map(
    receipt.evidence.execution.tiers.map(entry => [
      entry.tier,
      entry,
    ]),
  );
  const tiers = [
    ...new Set([
      ...standard,
      ...receipt.evidence.execution.tiers.map(
        entry => entry.tier,
      ),
      receipt.tier,
    ]),
  ];
  const entries: TierEvidenceEntryView[] = tiers.map(tier => {
    const evidence = recorded.get(tier);
    const status: TierEvidenceEntryView['status'] =
      evidence?.status === 'failed'
        ? 'recorded-failure'
        : evidence?.status === 'passed'
          ? 'recorded-pass'
          : evidence?.status === 'cached'
            ? 'cached'
            : evidence?.status === 'skipped'
              ? 'skipped'
              : 'not-recorded';
    return {
      tier,
      label: tierLabel(tier),
      status,
      authoritative:
        evidence?.authoritative ?? false,
      detail:
        evidence?.detail ??
        'No execution at this tier is recorded in this finding.',
    };
  });
  const path = receipt.evidence.execution.tiers
    .filter(entry =>
      ['passed', 'failed', 'cached'].includes(entry.status),
    )
    .map(entry => tierLabel(entry.tier));
  return {
    entries,
    path:
      path.length > 0
        ? path
        : [tierLabel(receipt.tier)],
    caveat: receipt.evidence.execution.plan
      ? `Recorded promotion plan: ${receipt.evidence.execution.plan}.`
      : 'Only explicitly recorded tier executions are shown.',
  };
};

const evidenceEntries = (
  input: FindingViewModelInput,
): readonly EvidenceEntryView[] => {
  const receiptPath = input.receiptPath;
  const entries: EvidenceEntryView[] = [
    {
      id: 'receipt',
      label: 'Receipt',
      status: 'recorded',
      ...(receiptPath ? { path: receiptPath } : {}),
      summary: `Validated receipt schema v${String(
        input.receipt.receiptVersion,
      )}.`,
      json: stableStringify(input.receipt, 2),
    },
  ];
  for (const [name, file] of Object.entries(
    input.files ?? {},
  )) {
    if (!file) continue;
    if (file.status === 'present') {
      entries.push({
        id: name,
        label: humanLabel(name),
        status: 'recorded',
        path: file.path,
        summary: 'Associated evidence file loaded.',
        json: stableStringify(file.value, 2),
      });
    } else {
      entries.push({
        id: name,
        label: humanLabel(name),
        status:
          file.status === 'missing'
            ? 'missing'
            : 'incompatible',
        path: file.path,
        summary:
          file.status === 'missing'
            ? 'Associated evidence file is missing.'
            : file.error,
      });
    }
  }
  if (input.bundle) {
    entries.push({
      id: 'evidence-manifest',
      label: 'Evidence manifest',
      status:
        input.bundle.status === 'present'
          ? input.bundle.verification.matches
            ? 'recorded'
            : 'incompatible'
          : input.bundle.status === 'missing'
            ? 'missing'
            : 'incompatible',
      path: input.bundle.path,
      summary:
        input.bundle.status === 'present'
          ? input.bundle.verification.matches
            ? 'Receipt and sidecar bytes match the recorded bundle hashes.'
            : 'One or more receipt bundle hashes do not match.'
          : input.bundle.status === 'missing'
            ? 'No bundle manifest is available for this finding.'
            : input.bundle.error,
      ...(input.bundle.status === 'present'
        ? {
            json: stableStringify(
              input.bundle.value,
              2,
            ),
          }
        : {}),
    });
  }
  if (input.replay) {
    entries.push({
      id: 'replay-evidence',
      label: 'Replay evidence',
      status:
        input.replay.status === 'present'
          ? 'recorded'
          : input.replay.status === 'missing'
            ? 'missing'
            : 'incompatible',
      path: input.replay.path,
      summary:
        input.replay.status === 'present'
          ? 'Receipt-bound replay evidence loaded.'
          : input.replay.status === 'missing'
            ? 'No replay evidence has been recorded.'
            : input.replay.error,
      ...(input.replay.status === 'present'
        ? {
            json: stableStringify(
              input.replay.value,
              2,
            ),
          }
        : {}),
    });
  }
  if (input.receipt.evidence.artifacts.length > 0) {
    entries.push({
      id: 'artifacts',
      label: 'Attached artefacts',
      status: 'recorded',
      summary: `${String(
        input.receipt.evidence.artifacts.length,
      )} attached artefact reference(s) recorded.`,
      json: stableStringify(
        input.receipt.evidence.artifacts,
        2,
      ),
    });
  }
  entries.push({
    id: 'transformations',
    label: 'Transformations',
    status: input.receipt.transformations
      ? 'recorded'
      : 'missing',
    summary: input.receipt.transformations
      ? `${String(
          input.receipt.transformations.length,
        )} transformation(s) recorded.`
      : 'No transformations are recorded for this finding.',
    ...(input.receipt.transformations
      ? {
          json: stableStringify(
            input.receipt.transformations,
            2,
          ),
        }
      : {}),
  });
  return entries;
};

const minimalProofMarkdown = (
  input: FindingViewModelInput,
  actors: readonly string[],
  ordering: readonly string[],
): string => {
  const items = worldItems(
    input.receipt.world,
    input.receipt.evidence.display.worldFields,
  );
  return [
    `### ${input.receipt.id} — minimal proof`,
    '',
    `**Rule:** ${
      input.receipt.description ?? input.receipt.lawId
    }`,
    '',
    '**World**',
    ...items.map(item => `- ${item.label}: ${item.value}`),
    '',
    '**Actors**',
    ...(actors.length > 0
      ? actors.map(actor => `- ${actor}`)
      : ['- Not recorded']),
    '',
    '**Required ordering**',
    ...(ordering.length > 0
      ? ordering.map(
          (step, index) => `${String(index + 1)}. ${step}`,
        )
      : ['1. No ordered history was recorded.']),
    '',
    '**Contradiction**',
    input.receipt.error.message,
    '',
    `Replay: \`${input.receipt.replay}\``,
  ].join('\n');
};

const environmentRecord = (
  receipt: Receipt,
): Record<string, unknown> => ({ ...receipt.environment });

const whatBrokeView = (
  receipt: Receipt,
  visual: ReturnType<typeof createLawVisual>,
): {
  readonly summary: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'recorded';
} => {
  const expected =
    receipt.description ??
    `The law "${receipt.lawId}" should hold.`;
  switch (visual.kind) {
    case 'invariant':
      return {
        summary: `A generated case crossed the required invariant boundary: ${receipt.error.message}`,
        expected,
        observed: visual.observedText,
        status: 'recorded',
      };
    case 'metamorph':
      return {
        summary: `${
          visual.transformations.join(', ') ||
          'The recorded transformation'
        } changed business meaning: ${receipt.error.message}`,
        expected,
        observed: `${String(
          visual.differences.length,
        )} meaningful observation difference${
          visual.differences.length === 1 ? '' : 's'
        } recorded.`,
        status: 'recorded',
      };
    case 'parity':
      return {
        summary: `${String(
          visual.authorities.length,
        )} recorded authorities formed ${String(
          visual.groups.length,
        )} disagreement groups: ${receipt.error.message}`,
        expected,
        observed: visual.groups
          .map(
            group =>
              `${group.label}: ${group.authorities.join(', ')}`,
          )
          .join('; '),
        status: 'recorded',
      };
    case 'atomic': {
      const partial = visual.effects.filter(
        effect => effect.state === 'partial',
      );
      return {
        summary: `Failure injection at ${visual.failpoint} left a partial transition: ${receipt.error.message}`,
        expected,
        observed:
          partial.length > 0
            ? `${String(partial.length)} partial effect${
                partial.length === 1 ? '' : 's'
              }: ${partial.map(effect => effect.path).join(', ')}`
            : receipt.error.message,
        status: 'recorded',
      };
    }
    case 'race': {
      const violation = visual.events.find(
        event => event.kind === 'violation',
      );
      return {
        summary: `The recorded interleaving reached a forbidden event${
          violation ? ` at ${violation.label}` : ''
        }: ${receipt.error.message}`,
        expected,
        observed:
          violation?.detail ?? receipt.error.message,
        status: 'recorded',
      };
    }
  }
};

export const createFindingViewModel = (
  input: FindingViewModelInput,
): FindingViewModel => {
  const { receipt } = input;
  const visualEvidence = visualEvidenceFor(input);
  const primaryVisual = createLawVisual(
    receipt,
    visualEvidence,
  );
  const actors = visualActors(primaryVisual);
  const ordering = visualOrdering(primaryVisual);
  const replay = replayView(input);
  const repair = repairComparison(input);
  const integrity = integrityView(input, replay);
  const redactedPaths = collectRedactedPaths(receipt);
  const rawReceiptVersion =
    input.rawReceiptVersion ?? receipt.receiptVersion;
  const compatibilityMessages: string[] = [];
  if (rawReceiptVersion !== receipt.receiptVersion) {
    compatibilityMessages.push(
      `Receipt schema v${String(
        rawReceiptVersion,
      )} was migrated in memory to v${String(
        receipt.receiptVersion,
      )}.`,
    );
  }
  if (receipt.history.length === 0) {
    compatibilityMessages.push(
      'No event history was recorded for this finding.',
    );
  }
  if (!visualEvidence.failureIdentity) {
    compatibilityMessages.push(
      'Structured failure identity is unavailable.',
    );
  }
  const statement = receipt.description ?? receipt.lawId;
  const whatBroke = whatBrokeView(
    receipt,
    primaryVisual,
  );
  const loadedArtifacts = new Map(
    (input.artifacts ?? []).map(artifact => [
      artifact.id,
      artifact,
    ]),
  );
  return {
    identity: {
      findingId: receipt.id,
      lawId: receipt.lawId,
      lawKind: receipt.lawKind,
      lawKindLabel: lawKindLabel(receipt.lawKind),
      tier: receipt.tier,
      tierLabel: tierLabel(receipt.tier),
      createdAt: receipt.createdAt,
    },
    rule: {
      statement,
      descriptionStatus: receipt.description
        ? 'recorded'
        : 'missing',
    },
    verdict: {
      status: 'broken',
      label: 'Broken',
      errorName: receipt.error.name,
      message: receipt.error.message,
    },
    whatBroke,
    integrity,
    redaction: {
      count: redactedPaths.length,
      paths: redactedPaths,
      label:
        redactedPaths.length === 0
          ? 'No redaction markers'
          : `${String(redactedPaths.length)} redacted path${
              redactedPaths.length === 1 ? '' : 's'
            }`,
    },
    minimalProof: {
      world: worldItems(
        receipt.world,
        receipt.evidence.display.worldFields,
      ),
      actors,
      ordering,
      contradiction: receipt.error.message,
      markdown: minimalProofMarkdown(input, actors, ordering),
    },
    primaryVisual,
    shrinking: shrinkView(input),
    tiers: tierEvidence(receipt),
    replay,
    repair,
    evidence: {
      entries: evidenceEntries(input),
      receiptJson: stableStringify(receipt, 2),
      replayCommand: receipt.replay,
      sourceLocations:
        visualEvidence.sourceLocations ?? [],
      artifacts: receipt.evidence.artifacts.map(
        artifact => {
          const loaded = loadedArtifacts.get(artifact.id);
          return {
            ...artifact,
            status: loaded?.status ?? 'unavailable',
            ...(loaded?.mediaType
              ? { mediaType: loaded.mediaType }
              : artifact.mediaType
                ? { mediaType: artifact.mediaType }
                : {}),
            ...(loaded?.dataUrl
              ? { dataUrl: loaded.dataUrl }
              : {}),
            ...(loaded?.text
              ? { text: loaded.text }
              : {}),
            ...(loaded?.error
              ? { error: loaded.error }
              : {}),
          };
        },
      ),
    },
    compatibility: {
      supported:
        receipt.receiptVersion === CURRENT_RECEIPT_VERSION,
      migratedInMemory:
        rawReceiptVersion !== receipt.receiptVersion,
      messages: compatibilityMessages,
    },
    raw: {
      receipt,
      environment: environmentRecord(receipt),
    },
  };
};
