import {
  RuleReplayAssertionError,
  RuleReplayError,
} from './errors.js';
import { measureComplexity } from './complexity.js';
import { semanticDiff } from './diff.js';
import { stableStringify } from './hash.js';
import type {
  AnyLaw,
  EnvironmentMetadata,
  FailureIdentity,
  FindingArtifact,
  FindingEvidence,
  FindingShrinkAttempt,
  FindingSourceLocation,
  FindingStateTransition,
  FindingTierExecution,
  LawCaseResult,
  UnknownRecord,
  WorldDisplayField,
} from './types.js';

const isRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value);

const visibleString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim()
    ? value.trim()
    : undefined;

const detailPaths = (details: unknown): readonly string[] => {
  if (!isRecord(details)) return [];
  const paths = new Set<string>();
  for (const key of ['field', 'path', 'effect']) {
    const value = visibleString(details[key]);
    if (value) paths.add(value);
  }
  for (const key of ['paths', 'effects', 'changedPaths']) {
    const value = details[key];
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      const path = visibleString(item);
      if (path) paths.add(path);
    }
  }
  for (const [beforeKey, afterKey] of [
    ['before', 'after'],
    ['initial', 'failed'],
    ['initial', 'success'],
  ] as const) {
    if (
      Object.hasOwn(details, beforeKey) &&
      Object.hasOwn(details, afterKey)
    ) {
      for (const change of semanticDiff(
        details[beforeKey],
        details[afterKey],
      )) {
        if (change.path) paths.add(change.path);
      }
    }
  }
  if (isRecord(details.observations)) {
    const entries = Object.entries(details.observations);
    const first = entries[0];
    if (first) {
      for (const [, observation] of entries.slice(1)) {
        for (const change of semanticDiff(
          first[1],
          observation,
        )) {
          if (change.path) paths.add(change.path);
        }
      }
    }
  }
  return [...paths].sort();
};

const relationName = (law: AnyLaw): string =>
  typeof law.must === 'object' &&
  law.must !== null &&
  '__ruleReplayRelation' in law.must
    ? law.must.name
    : 'custom';

const errorClassification = (error: Error): string => {
  if (error instanceof RuleReplayAssertionError) {
    return 'assertion';
  }
  if (error instanceof RuleReplayError) return error.code;
  return error.name || 'Error';
};

export const failureIdentityFor = (
  law: AnyLaw,
  error: Error,
): FailureIdentity => {
  const paths =
    error instanceof RuleReplayAssertionError
      ? detailPaths(error.details)
      : [];
  return Object.freeze({
    lawId: law.id,
    relation: relationName(law),
    classification: errorClassification(error),
    paths: Object.freeze(
      paths.length > 0 ? paths : ['observations'],
    ),
  });
};

export const failureIdentityMatches = (
  left: FailureIdentity,
  right: FailureIdentity,
): boolean =>
  stableStringify(left) === stableStringify(right);

const parseSource = (
  source: string,
): Omit<FindingSourceLocation, 'eventId'> | undefined => {
  const trimmed = source.trim();
  const lineAndColumn = /^(.*):(\d+):(\d+)$/.exec(
    trimmed,
  );
  const lineOnly =
    lineAndColumn ??
    /^(.*):(\d+)$/.exec(trimmed);
  const file = (
    lineAndColumn?.[1] ??
    lineOnly?.[1] ??
    trimmed
  ).trim();
  if (!file) return undefined;
  const line =
    lineOnly?.[2] === undefined
      ? undefined
      : Number(lineOnly[2]);
  const column =
    lineAndColumn?.[3] === undefined
      ? undefined
      : Number(lineAndColumn[3]);
  return {
    file: file.startsWith('file://')
      ? new URL(file).pathname
      : file,
    ...(Number.isSafeInteger(line) && line! > 0
      ? { line }
      : {}),
    ...(Number.isSafeInteger(column) && column! > 0
      ? { column }
      : {}),
  };
};

const sourceFromRecord = (
  value: unknown,
  eventId: string,
): FindingSourceLocation | undefined => {
  if (!isRecord(value)) return undefined;
  const file = visibleString(value.file);
  if (!file) return undefined;
  const line =
    typeof value.line === 'number' &&
    Number.isSafeInteger(value.line) &&
    value.line > 0
      ? value.line
      : undefined;
  const column =
    typeof value.column === 'number' &&
    Number.isSafeInteger(value.column) &&
    value.column > 0
      ? value.column
      : undefined;
  const symbol = visibleString(value.symbol);
  return {
    eventId,
    file,
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    ...(symbol === undefined ? {} : { symbol }),
  };
};

const historyEventId = (
  entry: UnknownRecord,
  index: number,
): string =>
  visibleString(entry.id) ?? `history-${String(index + 1)}`;

const sourceLocations = (
  law: AnyLaw,
  result: LawCaseResult,
): readonly FindingSourceLocation[] => {
  const locations = result.history?.flatMap((entry, index) => {
    const eventId = historyEventId(entry, index);
    const source = sourceFromRecord(
      isRecord(entry.source) ? entry.source : entry,
      eventId,
    );
    return source ? [source] : [];
  }) ?? [];
  const lawSource = law.source
    ? parseSource(law.source)
    : undefined;
  if (lawSource) {
    locations.push({
      eventId: 'verdict',
      ...lawSource,
    });
  }
  const unique = new Map(
    locations.map(location => [
      `${location.eventId}\u0000${location.file}\u0000${String(
        location.line ?? '',
      )}\u0000${String(location.column ?? '')}`,
      location,
    ]),
  );
  return Object.freeze([...unique.values()]);
};

const stateTransitions = (
  result: LawCaseResult,
): readonly FindingStateTransition[] =>
  Object.freeze(
    (result.history ?? []).flatMap((entry, index) => {
      const before =
        Object.hasOwn(entry, 'before')
          ? entry.before
          : entry.stateBefore;
      const after =
        Object.hasOwn(entry, 'after')
          ? entry.after
          : entry.stateAfter;
      if (before === undefined && after === undefined) return [];
      const supplied = Array.isArray(entry.changedPaths)
        ? entry.changedPaths.filter(
            (value): value is string =>
              typeof value === 'string' && Boolean(value.trim()),
          )
        : [];
      const changedPaths =
        supplied.length > 0
          ? supplied
          : semanticDiff(before, after)
              .map(change => change.path)
              .filter(Boolean);
      return [
        {
          eventId: historyEventId(entry, index),
          ...(before === undefined ? {} : { before }),
          ...(after === undefined ? {} : { after }),
          changedPaths: Object.freeze([...changedPaths]),
        },
      ];
    }),
  );

const artifacts = (
  environment: EnvironmentMetadata,
): readonly FindingArtifact[] => {
  const candidates = Array.isArray(
    environment.browserArtifacts,
  )
    ? environment.browserArtifacts
    : [];
  return Object.freeze(
    candidates.flatMap((candidate, index) => {
      if (!isRecord(candidate)) return [];
      const path = visibleString(candidate.path);
      const name = visibleString(candidate.name);
      const type = visibleString(candidate.type);
      if (!path || !name || !type) return [];
      const mediaType = visibleString(
        candidate.mediaType,
      );
      const sha256 =
        typeof candidate.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(candidate.sha256)
          ? candidate.sha256
          : undefined;
      return [
        {
          id: `artifact-${String(index + 1)}`,
          type,
          name,
          path,
          ...(mediaType ? { mediaType } : {}),
          ...(sha256 ? { sha256 } : {}),
        },
      ];
    }),
  );
};

const contenderCount = (
  law: AnyLaw,
  result: LawCaseResult,
): number => {
  if (law.kind !== 'race') return 0;
  return Array.isArray(result.results)
    ? result.results.length
    : 0;
};

export interface CreateFindingEvidenceInput {
  readonly law: AnyLaw;
  readonly error: Error;
  readonly result: LawCaseResult;
  readonly originalResult?: LawCaseResult;
  readonly originalWorld: unknown;
  readonly minimalWorld: unknown;
  readonly environment: EnvironmentMetadata;
  readonly attemptedShrinks: number | null;
  readonly acceptedShrinks: number;
  readonly rejectedDifferentFailure: number | null;
  readonly shrinkAttempts: readonly FindingShrinkAttempt[];
  readonly requestedRuns: number | null;
  readonly executedCases: number | null;
  readonly successfulCases: number | null;
  readonly caseIndex: number | null;
  readonly runId?: string;
  readonly executionPlan?: string;
  readonly tierExecutions: readonly FindingTierExecution[];
  readonly displayFields: readonly WorldDisplayField[];
}

export const createFindingEvidence = (
  input: CreateFindingEvidenceInput,
): FindingEvidence => {
  const originalResult = input.originalResult ?? input.result;
  const originalHistory = originalResult.history ?? [];
  const minimalHistory = input.result.history ?? [];
  const originalContenders = contenderCount(
    input.law,
    originalResult,
  );
  const minimalContenders = contenderCount(
    input.law,
    input.result,
  );
  const errorDetails =
    input.error instanceof RuleReplayAssertionError
      ? input.error.details
      : undefined;
  return Object.freeze({
    failureIdentity: failureIdentityFor(
      input.law,
      input.error,
    ),
    ...(errorDetails === undefined
      ? {}
      : { errorDetails }),
    ...(input.result.changedWorld === undefined
      ? {}
      : { changedWorld: input.result.changedWorld }),
    sourceLocations: sourceLocations(
      input.law,
      input.result,
    ),
    stateTransitions: stateTransitions(input.result),
    shrink: Object.freeze({
      attempted: input.attemptedShrinks,
      accepted: input.acceptedShrinks,
      rejectedDifferentFailure:
        input.rejectedDifferentFailure,
      attempts: Object.freeze([
        ...input.shrinkAttempts,
      ]),
      originalComplexity: measureComplexity(
        input.originalWorld,
        {
          actionCount: originalHistory.length,
          contenderCount: originalContenders,
          eventCount: originalHistory.length,
          transformationCount:
            originalResult.transformations?.length ?? 0,
          displayFields: input.displayFields,
        },
      ),
      minimalComplexity: measureComplexity(
        input.minimalWorld,
        {
          actionCount: minimalHistory.length,
          contenderCount: minimalContenders,
          eventCount: minimalHistory.length,
          transformationCount:
            input.result.transformations?.length ?? 0,
          displayFields: input.displayFields,
        },
      ),
    }),
    execution: Object.freeze({
      ...(input.runId
        ? { runId: input.runId }
        : {}),
      requestedRuns: input.requestedRuns,
      executedCases: input.executedCases,
      successfulCases: input.successfulCases,
      caseIndex: input.caseIndex,
      ...(input.executionPlan
        ? { plan: input.executionPlan }
        : {}),
      tiers: Object.freeze([...input.tierExecutions]),
    }),
    artifacts: artifacts(input.environment),
    comparison: Object.freeze({
      normalisedPaths: Object.freeze(
        input.law.kind === 'parity'
          ? [
              ...(input.law.comparison
                ?.normalisedPaths ?? []),
            ]
          : [],
      ),
      omittedPaths: Object.freeze(
        input.law.kind === 'parity'
          ? [
              ...(input.law.comparison?.omittedPaths ??
                []),
            ]
          : [],
      ),
    }),
    display: Object.freeze({
      worldFields: Object.freeze([...input.displayFields]),
    }),
  });
};
