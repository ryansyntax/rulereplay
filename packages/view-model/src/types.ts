import type {
  EvidenceBundleManifest,
  EvidenceBundleVerification,
  FailureIdentity,
  FindingShrinkAttempt,
  FindingSourceLocation,
  FindingStateTransition,
  LawKind,
  Receipt,
  ReplayResult,
  ReplaySuccess,
  SemanticChange,
  TierName,
  UnknownRecord,
} from '@rulereplay/core';

export type EvidenceStatus =
  | 'recorded'
  | 'derived'
  | 'missing'
  | 'redacted'
  | 'incompatible';

export type LoadedEvidenceFile =
  | {
      readonly status: 'present';
      readonly path: string;
      readonly value: unknown;
    }
  | {
      readonly status: 'missing';
      readonly path: string;
    }
  | {
      readonly status: 'invalid';
      readonly path: string;
      readonly error: string;
    };

export type ReplayEvidenceInput =
  | {
      readonly status: 'present';
      readonly path: string;
      readonly value: ReplayResult | ReplaySuccess;
    }
  | {
      readonly status: 'missing';
      readonly path: string;
    }
  | {
      readonly status: 'invalid';
      readonly path: string;
      readonly error: string;
    };

export type BundleEvidenceInput =
  | {
      readonly status: 'present';
      readonly path: string;
      readonly value: EvidenceBundleManifest;
      readonly verification: EvidenceBundleVerification;
    }
  | {
      readonly status: 'missing';
      readonly path: string;
    }
  | {
      readonly status: 'invalid';
      readonly path: string;
      readonly error: string;
    };

export interface LoadedArtifactEvidence {
  readonly id: string;
  readonly status:
    | 'present'
    | 'missing'
    | 'modified'
    | 'unavailable';
  readonly path: string;
  readonly mediaType?: string;
  readonly dataUrl?: string;
  readonly text?: string;
  readonly error?: string;
}

export interface ComplexityMeasure {
  readonly serializedBytes: number;
  readonly objectNodes: number;
  readonly collectionItems: number;
  readonly actionCount: number;
  readonly contenderCount: number;
  readonly eventCount: number;
  readonly transformationCount: number;
  readonly nonDefaultScalars: number;
  readonly domain: Readonly<Record<string, number>>;
}

export type FailureIdentityEvidence = FailureIdentity;

export type ShrinkAttemptEvidence = FindingShrinkAttempt;

export type SourceLocationEvidence = FindingSourceLocation;

export type StateTransitionEvidence = FindingStateTransition;

export interface VisualEvidenceMetadata {
  readonly failureIdentity?: FailureIdentityEvidence;
  readonly sourceLocations?: readonly SourceLocationEvidence[];
  readonly shrinkSummary?: {
    readonly attempted?: number;
    readonly accepted?: number;
    readonly durationMs?: number;
    readonly originalComplexity?: Partial<ComplexityMeasure>;
    readonly minimalComplexity?: Partial<ComplexityMeasure>;
  };
  readonly stateTransitions?: readonly StateTransitionEvidence[];
  readonly domainComplexity?: {
    readonly original?: Readonly<Record<string, number>>;
    readonly minimal?: Readonly<Record<string, number>>;
  };
}

export interface FindingViewModelInput {
  readonly receipt: Receipt;
  readonly rawReceiptVersion?: number;
  readonly receiptPath?: string;
  readonly files?: {
    readonly world?: LoadedEvidenceFile;
    readonly observations?: LoadedEvidenceFile;
    readonly history?: LoadedEvidenceFile;
  };
  readonly replay?: ReplayEvidenceInput;
  readonly bundle?: BundleEvidenceInput;
  readonly artifacts?: readonly LoadedArtifactEvidence[];
  readonly visualEvidence?: VisualEvidenceMetadata;
  readonly currentEnvironment?: {
    readonly node: string;
    readonly ruleReplayVersion: string;
  };
}

export interface FindingIdentityView {
  readonly findingId: string;
  readonly lawId: string;
  readonly lawKind: LawKind;
  readonly lawKindLabel: string;
  readonly tier: TierName;
  readonly tierLabel: string;
  readonly createdAt: string;
}

export interface RuleView {
  readonly statement: string;
  readonly descriptionStatus: EvidenceStatus;
}

export interface VerdictView {
  readonly status: 'broken';
  readonly label: 'Broken';
  readonly errorName: string;
  readonly message: string;
}

export interface WhatBrokeView {
  readonly summary: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: EvidenceStatus;
}

export interface WorldItemView {
  readonly path: string;
  readonly label: string;
  readonly value: string;
  readonly status: EvidenceStatus;
}

export interface MinimalProofView {
  readonly world: readonly WorldItemView[];
  readonly actors: readonly string[];
  readonly ordering: readonly string[];
  readonly contradiction: string;
  readonly markdown: string;
}

export interface InvariantVisualView {
  readonly kind: 'invariant';
  readonly observed: unknown;
  readonly observedText: string;
  readonly required: string;
  readonly fieldPath?: string;
  readonly textAlternative: string;
}

export interface MetamorphVisualView {
  readonly kind: 'metamorph';
  readonly originalWorld: unknown;
  readonly changedWorld?: unknown;
  readonly changedWorldStatus: 'recorded' | 'missing';
  readonly transformations: readonly string[];
  readonly before: unknown;
  readonly after: unknown;
  readonly differences: readonly SemanticChange[];
  readonly textAlternative: string;
}

export interface AuthorityObservationView {
  readonly name: string;
  readonly label: string;
  readonly observation: unknown;
  readonly observationText: string;
  readonly group: number;
}

export interface AuthorityGroupView {
  readonly id: number;
  readonly label: string;
  readonly authorities: readonly string[];
}

export interface ParityVisualView {
  readonly kind: 'parity';
  readonly authorities: readonly AuthorityObservationView[];
  readonly groups: readonly AuthorityGroupView[];
  readonly differences: readonly SemanticChange[];
  readonly normalisationStatus:
    | 'recorded'
    | 'unavailable';
  readonly normalisedPaths: readonly string[];
  readonly omittedPaths: readonly string[];
  readonly textAlternative: string;
}

export type EffectState =
  | 'rolled-back'
  | 'committed'
  | 'partial'
  | 'unknown';

export interface AtomicEffectView {
  readonly path: string;
  readonly initial: unknown;
  readonly success: unknown;
  readonly failed: unknown;
  readonly state: EffectState;
}

export interface AtomicProbeView {
  readonly index: number;
  readonly failpoint: string;
  readonly reached: boolean;
  readonly returned: boolean;
  readonly outcome: 'failure' | 'success' | 'unknown';
}

export interface AtomicProviderOutcomeView {
  readonly attemptId: string;
  readonly status:
    | 'accepted'
    | 'rejected'
    | 'ambiguous';
  readonly detail: string;
}

export interface AtomicVisualView {
  readonly kind: 'atomic';
  readonly failpoint: string;
  readonly effects: readonly AtomicEffectView[];
  readonly probes: readonly AtomicProbeView[];
  readonly providerOutcomes: readonly AtomicProviderOutcomeView[];
  readonly textAlternative: string;
}

export interface RaceEventView {
  readonly id: string;
  readonly index: number;
  readonly actor: string;
  readonly label: string;
  readonly kind:
    | 'checkpoint'
    | 'event'
    | 'outcome'
    | 'violation';
  readonly detail?: string;
  readonly meaningful: boolean;
  readonly stateStatus:
    | 'recorded'
    | 'not-observed';
  readonly stateChanges: readonly SemanticChange[];
  readonly source?: SourceLocationEvidence;
}

export interface RaceVisualView {
  readonly kind: 'race';
  readonly lanes: readonly string[];
  readonly events: readonly RaceEventView[];
  readonly totalEvents: number;
  readonly hiddenEvents: number;
  readonly truncatedEvents: number;
  readonly scheduleStatus:
    | 'recorded-complete'
    | 'recorded-incomplete'
    | 'not-recorded';
  readonly textAlternative: string;
}

export type LawVisualView =
  | InvariantVisualView
  | MetamorphVisualView
  | ParityVisualView
  | AtomicVisualView
  | RaceVisualView;

export interface ShrinkStepView {
  readonly index: number;
  readonly path: string | null;
  readonly label: string;
  readonly summary: string;
  readonly world: unknown;
  readonly complexity: ComplexityMeasure;
  readonly changeFromPrevious: readonly SemanticChange[];
}

export interface RemovedEvidenceView {
  readonly path: string;
  readonly value: unknown;
  readonly kind: SemanticChange['kind'];
}

export interface ShrinkAttemptView {
  readonly index: number;
  readonly outcome:
    | 'accepted'
    | 'no-violation'
    | 'different-failure';
  readonly label: string;
  readonly detail: string;
  readonly world: unknown;
  readonly failureIdentity?: FailureIdentityEvidence;
}

export interface ShrinkView {
  readonly source: string;
  readonly complete: boolean;
  readonly attempts?: number;
  readonly accepted: number;
  readonly durationMs?: number;
  readonly original: ComplexityMeasure;
  readonly minimal: ComplexityMeasure;
  readonly steps: readonly ShrinkStepView[];
  readonly attemptHistory: readonly ShrinkAttemptView[];
  readonly removed: readonly RemovedEvidenceView[];
  readonly identity:
    | {
        readonly status: 'recorded';
        readonly value: FailureIdentityEvidence;
        readonly message: string;
      }
    | {
        readonly status: 'unavailable';
        readonly message: string;
      };
}

export interface TierEvidenceEntryView {
  readonly tier: string;
  readonly label: string;
  readonly status:
    | 'recorded-failure'
    | 'recorded-pass'
    | 'cached'
    | 'skipped'
    | 'not-recorded';
  readonly authoritative: boolean;
  readonly detail: string;
}

export interface TierEvidenceView {
  readonly entries: readonly TierEvidenceEntryView[];
  readonly path: readonly string[];
  readonly caveat: string;
}

export interface ReplayView {
  readonly status:
    | 'not-replayed'
    | 'reproduced'
    | 'passed-after-repair'
    | 'failed-differently'
    | 'environment-mismatch'
    | 'receipt-modified'
    | 'invalid-evidence';
  readonly label: string;
  readonly detail: string;
  readonly replayedAt?: string;
  readonly semanticOutcome?:
    | 'reproduced'
    | 'passed-after-repair'
    | 'failed-differently'
    | 'execution-error';
  readonly environmentDifferences: readonly string[];
}

export interface RepairComparisonView {
  readonly status:
    | 'unavailable'
    | 'reproduced'
    | 'fixed'
    | 'failed-differently';
  readonly label: string;
  readonly detail: string;
  readonly originalObservation?: unknown;
  readonly currentObservation?: unknown;
  readonly differences: readonly SemanticChange[];
  readonly originalError?: string;
  readonly currentError?: string;
}

export interface IntegrityFileView {
  readonly name: string;
  readonly path: string;
  readonly status: 'matched' | 'missing' | 'modified' | 'invalid';
  readonly detail: string;
}

export interface IntegrityView {
  readonly status:
    | 'verified'
    | 'bundle-matched'
    | 'unverified'
    | 'failed'
    | 'incomplete';
  readonly label: string;
  readonly detail: string;
  readonly receiptFingerprint: string;
  readonly receiptVersion: number;
  readonly rawReceiptVersion: number;
  readonly migratedInMemory: boolean;
  readonly files: readonly IntegrityFileView[];
}

export interface RedactionView {
  readonly count: number;
  readonly paths: readonly string[];
  readonly label: string;
}

export interface EvidenceEntryView {
  readonly id: string;
  readonly label: string;
  readonly status: EvidenceStatus;
  readonly path?: string;
  readonly summary: string;
  readonly json?: string;
}

export interface EvidenceView {
  readonly entries: readonly EvidenceEntryView[];
  readonly receiptJson: string;
  readonly replayCommand: string;
  readonly sourceLocations: readonly SourceLocationEvidence[];
  readonly artifacts: readonly {
    readonly id: string;
    readonly type: string;
    readonly name: string;
    readonly path: string;
    readonly status:
      | 'present'
      | 'missing'
      | 'modified'
      | 'unavailable';
    readonly mediaType?: string;
    readonly dataUrl?: string;
    readonly text?: string;
    readonly error?: string;
  }[];
}

export interface CompatibilityView {
  readonly supported: boolean;
  readonly migratedInMemory: boolean;
  readonly messages: readonly string[];
}

export interface FindingViewModel {
  readonly identity: FindingIdentityView;
  readonly rule: RuleView;
  readonly verdict: VerdictView;
  readonly whatBroke: WhatBrokeView;
  readonly integrity: IntegrityView;
  readonly redaction: RedactionView;
  readonly minimalProof: MinimalProofView;
  readonly primaryVisual: LawVisualView;
  readonly shrinking: ShrinkView;
  readonly tiers: TierEvidenceView;
  readonly replay: ReplayView;
  readonly repair: RepairComparisonView;
  readonly evidence: EvidenceView;
  readonly compatibility: CompatibilityView;
  readonly raw: {
    readonly receipt: Receipt;
    readonly environment: UnknownRecord;
  };
}

export interface ProjectFindingView {
  readonly findingId: string;
  readonly lawId: string;
  readonly lawKind: LawKind;
  readonly lawKindLabel: string;
  readonly rule: string;
  readonly tier: TierName;
  readonly tierLabel: string;
  readonly createdAt: string;
  readonly integrityStatus: IntegrityView['status'];
  readonly integrityLabel: string;
  readonly replayStatus: ReplayView['status'];
  readonly replayLabel: string;
  readonly minimalSummary: string;
  readonly redactedCount: number;
  readonly runId?: string;
  readonly plan?: string;
  readonly recurringKey?: string;
}

export interface ProjectRunSummaryView {
  readonly runId: string;
  readonly plan?: string;
  readonly findingCount: number;
  readonly lawCount: number;
  readonly laws: readonly string[];
  readonly tiers: readonly TierName[];
  readonly firstRecorded: string;
  readonly lastRecorded: string;
  readonly reproduced: number;
  readonly fixed: number;
  readonly unreplayed: number;
  readonly integrityWarnings: number;
}

export interface ProjectRecurringFailureView {
  readonly key: string;
  readonly lawId: string;
  readonly relation: string;
  readonly classification: string;
  readonly paths: readonly string[];
  readonly count: number;
  readonly findingIds: readonly string[];
  readonly firstSeen: string;
  readonly lastSeen: string;
}

export interface ProjectLawHistoryView {
  readonly lawId: string;
  readonly count: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly tiers: readonly TierName[];
  readonly latestReplayLabel: string;
}

export interface ProjectFindingIssueView {
  readonly target: string;
  readonly message: string;
}

export interface ProjectViewModel {
  readonly generatedAt: string;
  readonly findings: readonly ProjectFindingView[];
  readonly runs: readonly ProjectRunSummaryView[];
  readonly recurringFailures: readonly ProjectRecurringFailureView[];
  readonly histories: readonly ProjectLawHistoryView[];
  readonly issues: readonly ProjectFindingIssueView[];
  readonly totals: {
    readonly findings: number;
    readonly runs: number;
    readonly laws: number;
    readonly reproduced: number;
    readonly fixed: number;
    readonly unreplayed: number;
    readonly integrityWarnings: number;
  };
  readonly filters: {
    readonly laws: readonly string[];
    readonly kinds: readonly LawKind[];
    readonly tiers: readonly TierName[];
    readonly replayStatuses: readonly ReplayView['status'][];
  };
}
