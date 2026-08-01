import type { Arbitrary } from 'fast-check';

export type Awaitable<T> = T | Promise<T>;
export type UnknownRecord = Record<string, unknown>;
export type LawKind =
  | 'invariant'
  | 'metamorph'
  | 'parity'
  | 'atomic'
  | 'race';

export type TierName =
  | 'pure'
  | 'model'
  | 'postgres'
  | 'route'
  | 'worker'
  | 'browser'
  | (string & {});

export interface ExecutionMetadata {
  lawId: string;
  tier: TierName;
  run: number;
  seed: number;
  path?: string;
  signal?: AbortSignal;
}

export interface RuleReplayProbe {
  hit(name: string, data?: UnknownRecord): Promise<void>;
}

export interface RunContext extends ExecutionMetadata {
  probe: RuleReplayProbe;
}

export type Given<TWorld> =
  | TWorld
  | Arbitrary<TWorld>
  | ((context: ExecutionMetadata) => Awaitable<TWorld>);

export type Observer<TResult, TObservation> = (
  result: TResult,
  context: RunContext,
) => Awaitable<TObservation>;

export interface Relation<TContext = unknown> {
  readonly __ruleReplayRelation: true;
  readonly name: string;
  readonly fingerprint?: unknown;
  check(context: TContext): Awaitable<void>;
}

export type Assertion<TContext> =
  | Relation<TContext>
  | ((context: TContext) => Awaitable<void>);

export interface Transform<T> {
  readonly __ruleReplayTransform: true;
  readonly name: string;
  readonly names: readonly string[];
  readonly fingerprint?: unknown;
  apply(value: T, context: RunContext): Awaitable<T>;
}

export type Change<T> =
  | Transform<T>
  | ((
      value: T,
      context: RunContext,
    ) => Awaitable<T>);

export interface Authority<TWorld, TResult = unknown> {
  readonly __ruleReplayAuthority?: true;
  readonly name?: string;
  run(world: TWorld, context: RunContext): Awaitable<TResult>;
  observe?: Observer<TResult, unknown>;
}

export type AuthorityFunction<TWorld, TResult = unknown> = (
  world: TWorld,
  context: RunContext,
) => Awaitable<TResult>;

export type AuthorityInput<TWorld, TResult = unknown> =
  | Authority<TWorld, TResult>
  | AuthorityFunction<TWorld, TResult>;

export interface LawBase<TWorld> {
  readonly __ruleReplayLaw: true;
  readonly kind: LawKind;
  readonly id: string;
  readonly description?: string;
  readonly given: Given<TWorld>;
  readonly covers?: readonly string[];
  readonly tags?: readonly string[];
  readonly tiers?: Readonly<Record<string, LawTierPreference>>;
  readonly source?: string;
  /**
   * Explicit semantic identity for behavior that is not visible in function
   * source, such as closed-over configuration or injected dependencies.
   *
   * Known-success caching is disabled when this is omitted.
   */
  readonly behaviorFingerprint?: unknown;
}

export interface LawTierPreference {
  runs?: number;
  promote?:
    | 'always'
    | 'minimal-counterexamples'
    | 'confirmed-postgres-failures'
    | 'never';
}

export interface InvariantContext<TWorld, TResult, TObservation> {
  world: TWorld;
  result: TResult;
  observation: TObservation;
  context: RunContext;
}

export interface InvariantLaw<
  TWorld = unknown,
  TResult = unknown,
  TObservation = TResult,
> extends LawBase<TWorld> {
  readonly kind: 'invariant';
  readonly run: AuthorityFunction<TWorld, TResult>;
  readonly observe?: Observer<TResult, TObservation>;
  readonly must: Assertion<
    InvariantContext<TWorld, TResult, TObservation>
  >;
}

export interface MetamorphContext<
  TWorld,
  TResult,
  TObservation,
> {
  world: TWorld;
  changedWorld: TWorld;
  beforeResult: TResult;
  afterResult: TResult;
  before: TObservation;
  after: TObservation;
  transformations: readonly string[];
  context: RunContext;
}

export interface MetamorphLaw<
  TWorld = unknown,
  TResult = unknown,
  TObservation = TResult,
> extends LawBase<TWorld> {
  readonly kind: 'metamorph';
  readonly change: Change<TWorld>;
  readonly run: AuthorityFunction<TWorld, TResult>;
  readonly observe?: Observer<TResult, TObservation>;
  readonly must: Assertion<
    MetamorphContext<TWorld, TResult, TObservation>
  >;
}

export interface ParityContext<TWorld, TObservation = unknown> {
  world: TWorld;
  results: Readonly<Record<string, unknown>>;
  observations: Readonly<Record<string, TObservation>>;
  context: RunContext;
}

export interface ParityLaw<
  TWorld = unknown,
  TObservation = unknown,
> extends LawBase<TWorld> {
  readonly kind: 'parity';
  readonly authorities: Readonly<
    Record<string, AuthorityInput<TWorld, any>>
  >;
  readonly clone?: (world: TWorld) => Awaitable<TWorld>;
  readonly observe?: Observer<unknown, TObservation>;
  readonly comparison?: {
    readonly normalisedPaths?: readonly string[];
    readonly omittedPaths?: readonly string[];
  };
  readonly must: Assertion<ParityContext<TWorld, TObservation>>;
}

export interface AtomicAttempt<TObservation = unknown> {
  failpoint: string;
  hit: boolean;
  returned: boolean;
  result?: unknown;
  error?: unknown;
  observation: TObservation;
}

export interface AtomicContext<TWorld, TObservation = unknown> {
  world: TWorld;
  initial: TObservation;
  success: TObservation;
  result: unknown;
  attempts: readonly AtomicAttempt<TObservation>[];
  context: RunContext;
}

export interface AtomicLaw<
  TWorld = unknown,
  TObservation = unknown,
> extends LawBase<TWorld> {
  readonly kind: 'atomic';
  readonly act: AuthorityFunction<TWorld, unknown>;
  readonly failAt: readonly string[];
  readonly observe: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TObservation>;
  readonly clone?: (world: TWorld) => Awaitable<TWorld>;
  readonly reset?: (
    original: TWorld,
    context: RunContext,
  ) => Awaitable<TWorld>;
  readonly must: Assertion<AtomicContext<TWorld, TObservation>>;
}

export interface RaceOutcome {
  index: number;
  status: 'fulfilled' | 'rejected';
  value?: unknown;
  reason?: unknown;
}

export interface RaceScheduleTurn {
  readonly contender: number;
  readonly checkpoint: string;
}

export interface EvidenceSourceLocation {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly symbol?: string;
}

export interface RaceCheckpointDisplay {
  readonly actor?: string;
  readonly label?: string;
  readonly meaningful?: boolean;
}

export interface RaceCheckpointMetadata {
  readonly id?: string;
  readonly display?: RaceCheckpointDisplay;
  readonly source?: EvidenceSourceLocation;
  readonly state?: {
    readonly before?: unknown;
    readonly after?: unknown;
    readonly changedPaths?: readonly string[];
  };
}

export interface RaceSchedule {
  readonly __ruleReplayRaceSchedule: true;
  readonly version: 1;
  readonly name: string;
  readonly turns: readonly RaceScheduleTurn[];
  readonly timeoutMs: number;
}

export interface RaceScheduleEvidence {
  readonly version: 1;
  readonly name: string;
  readonly planned: readonly RaceScheduleTurn[];
  readonly arrivals: readonly (
    RaceScheduleTurn & {
      readonly order: number;
    }
  )[];
  readonly released: readonly RaceScheduleTurn[];
  readonly timeoutMs: number;
  readonly complete: boolean;
}

export interface RaceContext<TWorld, TObservation = unknown> {
  world: TWorld;
  outcomes: readonly RaceOutcome[];
  winners: readonly RaceOutcome[];
  losers: readonly RaceOutcome[];
  observation: TObservation;
  schedule?: RaceScheduleEvidence;
  context: RunContext;
}

export interface RaceContenders<TWorld> {
  count: number | ((world: TWorld) => number);
  act: (
    world: TWorld,
    context: RunContext & {
      contender: number;
      start: Promise<void>;
      checkpoint: (
        name: string,
        metadata?: RaceCheckpointMetadata,
      ) => Promise<void>;
    },
  ) => Awaitable<unknown>;
  isWinner?: (
    outcome: RaceOutcome,
    context: RunContext,
  ) => Awaitable<boolean>;
}

export interface RaceLaw<
  TWorld = unknown,
  TObservation = unknown,
> extends LawBase<TWorld> {
  readonly kind: 'race';
  readonly contenders: RaceContenders<TWorld>;
  readonly schedule?:
    | RaceSchedule
    | ((
        world: TWorld,
        contenders: number,
      ) => RaceSchedule);
  readonly observe: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TObservation>;
  readonly must: Assertion<RaceContext<TWorld, TObservation>>;
}

export type AnyLaw =
  | InvariantLaw<any, any, any>
  | MetamorphLaw<any, any, any>
  | ParityLaw<any, any>
  | AtomicLaw<any, any>
  | RaceLaw<any, any>;

export interface TierExecutionInput<TWorld = unknown> {
  law: AnyLaw;
  world: TWorld;
  context: RunContext;
  execute: (worldOverride?: unknown) => Promise<LawCaseResult>;
}

export interface Tier {
  readonly __ruleReplayTier: true;
  readonly name: TierName;
  readonly runs?: number;
  readonly authoritative?: boolean;
  /**
   * Explicit semantic identity for closed-over adapter behavior.
   *
   * The built-in pure tier supplies its own stable identity.
   */
  readonly behaviorFingerprint?: unknown;
  setup?: () => Awaitable<void>;
  execute?: (
    input: TierExecutionInput,
  ) => Awaitable<LawCaseResult>;
  teardown?: () => Awaitable<void>;
  metadata?: (
    context?: RunContext,
  ) => Awaitable<UnknownRecord>;
}

export interface LawCaseResult {
  world: unknown;
  observations: unknown;
  results?: unknown;
  history?: readonly UnknownRecord[];
  transformations?: readonly string[];
  changedWorld?: unknown;
}

export interface EnvironmentMetadata {
  node: string;
  platform: string;
  arch: string;
  ruleReplayVersion: string;
  schemaHash?: string;
  migrationHash?: string;
  [key: string]: unknown;
}

export interface ShrinkStep {
  /**
   * Zero-based position in the failing chain. The initial failure is zero;
   * accepted shrinks start at one.
   */
  index: number;
  /**
   * Replayable fast-check path prefix when one is available.
   *
   * Legacy receipts may not contain enough information to recover a prefix.
   */
  path: string | null;
  world: unknown;
}

export type ShrinkProvenanceSource =
  | 'fast-check'
  | 'single-case'
  | 'legacy-v1';

export interface ShrinkProvenance {
  source: ShrinkProvenanceSource;
  /**
   * False only when an older receipt did not retain the complete shrink chain.
   */
  complete: boolean;
  seed: number;
  path: string;
  count: number;
  /**
   * Time from the first generated failure through completion of shrinking.
   * It is null when the source receipt predates shrink timing.
   */
  durationMs: number | null;
  /**
   * The first generated contradiction, or null when a legacy receipt did not
   * retain it.
   */
  initial: ShrinkStep | null;
  /**
   * Every accepted shrink after the initial failure, in execution order.
   * The last entry is the final counterexample when count is greater than zero.
   */
  accepted: readonly ShrinkStep[];
  final: ShrinkStep;
}

export interface FailureIdentity {
  readonly lawId: string;
  readonly relation: string;
  readonly classification: string;
  readonly paths: readonly string[];
}

export interface FindingSourceLocation
  extends EvidenceSourceLocation {
  readonly eventId: string;
}

export interface FindingStateTransition {
  readonly eventId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly changedPaths: readonly string[];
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

export interface WorldDisplayField {
  readonly path: string;
  readonly singular: string;
  readonly plural: string;
}

export interface FindingArtifact {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly path: string;
  readonly mediaType?: string;
  readonly sha256?: string;
}

export type FindingTierStatus =
  | 'passed'
  | 'failed'
  | 'cached'
  | 'skipped'
  | 'not-run';

export interface FindingTierExecution {
  readonly tier: TierName;
  readonly status: FindingTierStatus;
  readonly authoritative: boolean;
  readonly detail: string;
}

export interface FindingShrinkAttempt {
  readonly index: number;
  readonly outcome:
    | 'accepted'
    | 'no-violation'
    | 'different-failure';
  readonly world: unknown;
  readonly failureIdentity?: FailureIdentity;
}

export interface FindingEvidence {
  readonly failureIdentity?: FailureIdentity;
  readonly errorDetails?: unknown;
  readonly changedWorld?: unknown;
  readonly sourceLocations: readonly FindingSourceLocation[];
  readonly stateTransitions: readonly FindingStateTransition[];
  readonly shrink: {
    readonly attempted: number | null;
    readonly accepted: number;
    readonly rejectedDifferentFailure: number | null;
    readonly attempts: readonly FindingShrinkAttempt[];
    readonly originalComplexity?: ComplexityMeasure;
    readonly minimalComplexity?: ComplexityMeasure;
  };
  readonly execution: {
    readonly runId?: string;
    readonly requestedRuns: number | null;
    readonly executedCases: number | null;
    readonly successfulCases: number | null;
    readonly caseIndex: number | null;
    readonly plan?: string;
    readonly tiers: readonly FindingTierExecution[];
  };
  readonly artifacts: readonly FindingArtifact[];
  readonly comparison: {
    readonly normalisedPaths: readonly string[];
    readonly omittedPaths: readonly string[];
  };
  readonly display: {
    readonly worldFields: readonly WorldDisplayField[];
  };
}

interface ReceiptFields {
  id: string;
  lawId: string;
  lawKind: LawKind;
  description?: string;
  tier: TierName;
  seed: number;
  path: string;
  shrinkCount: number;
  world: unknown;
  observations: unknown;
  history: readonly UnknownRecord[];
  transformations?: readonly string[];
  error: {
    name: string;
    message: string;
    stack?: string;
  };
  environment: EnvironmentMetadata;
  createdAt: string;
  replay: string;
  tags?: readonly string[];
  covers?: readonly string[];
}

/**
 * The original receipt schema, retained at the migration boundary.
 */
export interface ReceiptV1 extends ReceiptFields {
  receiptVersion: 1;
}

/**
 * The v2 receipt schema added complete shrink provenance.
 */
export interface ReceiptV2 extends ReceiptFields {
  receiptVersion: 2;
  shrink: ShrinkProvenance;
}

/**
 * The v3 receipt schema introduced RuleReplay canonical JSON so replayable
 * typed worlds survive persistence without colliding with strings.
 */
export interface ReceiptV3 extends ReceiptFields {
  receiptVersion: 3;
  shrink: ShrinkProvenance;
}

/**
 * The current durable receipt schema. Version 4 adds structured, factual
 * investigation evidence without storing any viewer layout.
 */
export interface Receipt extends ReceiptFields {
  receiptVersion: 4;
  shrink: ShrinkProvenance;
  evidence: FindingEvidence;
}

export type SupportedReceipt =
  | ReceiptV1
  | ReceiptV2
  | ReceiptV3
  | Receipt;

export interface Finding {
  receipt: Receipt;
  directory?: string;
}

export type RunStatus = 'passed' | 'failed' | 'skipped' | 'cached';

export interface RunCacheMetrics {
  readonly enabled: boolean;
  readonly lookups: number;
  readonly hits: number;
  readonly hitRate: number | null;
}

export interface LawRunMetrics {
  readonly requestedRuns: number;
  readonly executedCases: number;
  readonly successfulCases: number;
  readonly totalDurationMs: number;
  readonly setupDurationMs: number;
  readonly executionDurationMs: number;
  readonly teardownDurationMs: number;
  readonly tierDurationMs: number;
  readonly shrinkDurationMs: number;
  readonly throughputPerSecond: number;
  readonly cache: RunCacheMetrics;
}

export interface RunMetricTotals {
  readonly results: number;
  readonly requestedRuns: number;
  readonly executedCases: number;
  readonly successfulCases: number;
  readonly totalDurationMs: number;
  readonly setupDurationMs: number;
  readonly executionDurationMs: number;
  readonly teardownDurationMs: number;
  readonly tierDurationMs: number;
  readonly shrinkDurationMs: number;
  readonly throughputPerSecond: number;
  readonly cache: RunCacheMetrics;
}

export interface RunMetrics extends RunMetricTotals {
  readonly byTier: Readonly<Record<string, RunMetricTotals>>;
}

export interface LawRunResult {
  law: AnyLaw;
  tier: TierName;
  status: RunStatus;
  runs: number;
  durationMs: number;
  seed: number;
  metrics: LawRunMetrics;
  environment?: EnvironmentMetadata;
  /**
   * Present only when the caller explicitly requests one-case evidence, such
   * as receipt replay. Ordinary generated runs do not retain passing worlds.
   */
  caseResult?: LawCaseResult;
  finding?: Finding;
  cacheHit?: boolean;
}

export interface RunEvent {
  type:
    | 'law:start'
    | 'law:pass'
    | 'law:fail'
    | 'law:skip'
    | 'run:start'
    | 'run:end';
  law?: AnyLaw;
  result?: LawRunResult;
  data?: UnknownRecord;
}

export type RunEventListener = (
  event: RunEvent,
) => Awaitable<void>;
