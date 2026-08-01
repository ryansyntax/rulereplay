import type {
  EventObject,
} from 'xstate';

export interface XStateSnapshotObservation<
  TContext = unknown,
> {
  value: unknown;
  context: TContext;
  status: string;
  tags: readonly string[];
  nodeIds: readonly string[];
  output?: unknown;
  error?: unknown;
}

export interface XStateTransitionObservation {
  id: string;
  source: string;
  targets: readonly string[];
  eventType: string;
  guard?: string;
  actions: readonly string[];
}

export interface XStateActionObservation {
  type: string;
  params?: unknown;
}

export interface XStateCoverage {
  states: readonly string[];
  transitions: readonly string[];
  guards: readonly string[];
  actions: readonly string[];
}

export interface XStatePath<
  TEvent extends EventObject = EventObject,
  TInput = unknown,
> {
  readonly __ruleReplayXStatePath: true;
  id: string;
  machineId: string;
  description: string;
  weight: number;
  events: readonly TEvent[];
  states: readonly XStateSnapshotObservation[];
  initial: XStateSnapshotObservation;
  final: XStateSnapshotObservation;
  coverage: XStateCoverage;
  input?: TInput;
}

export interface XStateExecution<
  TEvent extends EventObject = EventObject,
> {
  pathId: string;
  machineId: string;
  events: readonly TEvent[];
  snapshots: readonly XStateSnapshotObservation[];
  initial: XStateSnapshotObservation;
  final: XStateSnapshotObservation;
  transitions: readonly XStateTransitionObservation[];
  actions: readonly XStateActionObservation[];
  coverage: XStateCoverage;
}

export interface RuntimePathExecution<
  TEvent extends EventObject = EventObject,
  TResult = unknown,
  TObservation = unknown,
> {
  pathId: string;
  events: readonly TEvent[];
  results: readonly TResult[];
  final: TObservation;
}

export interface CoverageSection {
  covered: number;
  total: number;
  percent: number;
  coveredIds: readonly string[];
  missingIds: readonly string[];
}

export interface XStateCoverageReport {
  states: CoverageSection;
  transitions: CoverageSection;
  guards: CoverageSection;
  actions: CoverageSection;
}
