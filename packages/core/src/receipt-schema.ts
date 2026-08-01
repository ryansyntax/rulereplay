import { RuleReplayConfigurationError } from './errors.js';
import type {
  ComplexityMeasure,
  FindingEvidence,
  LawKind,
  Receipt,
  ReceiptV1,
  ReceiptV2,
  ReceiptV3,
  ShrinkProvenance,
  ShrinkStep,
  UnknownRecord,
} from './types.js';

export const CURRENT_RECEIPT_VERSION = 4 as const;

type ReceiptVersion = 1 | 2 | 3 | 4;

const lawKinds = new Set<LawKind>([
  'invariant',
  'metamorph',
  'parity',
  'atomic',
  'race',
]);
const provenanceSources = new Set([
  'fast-check',
  'single-case',
  'legacy-v1',
]);
const tierStatuses = new Set([
  'passed',
  'failed',
  'cached',
  'skipped',
  'not-run',
]);

const invalid = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid RuleReplay receipt: ${message}.`,
  );
};

const recordAt = (
  value: unknown,
  path: string,
): UnknownRecord => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return invalid(`${path} must be an object`);
  }
  return value as UnknownRecord;
};

const rejectUnknownKeys = (
  record: UnknownRecord,
  allowed: ReadonlySet<string>,
  path: string,
): void => {
  const unknown = Object.keys(record).find(
    key => !allowed.has(key),
  );
  if (unknown !== undefined) {
    invalid(`${path} contains unexpected field "${unknown}"`);
  }
};

const stringAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): string => {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    return invalid(`${path} must be a non-empty string`);
  }
  return value;
};

const visibleStringAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): string => {
  const value = stringAt(record, key, path);
  if (value.trim() !== value) {
    invalid(`${path} must not have surrounding whitespace`);
  }
  return value;
};

const integerAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): number => {
  const value = record[key];
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value)
  ) {
    return invalid(`${path} must be a safe integer`);
  }
  return value;
};

const nonNegativeIntegerAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): number => {
  const value = integerAt(record, key, path);
  if (value < 0) {
    return invalid(`${path} must be non-negative`);
  }
  return value;
};

const optionalStringAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): void => {
  const value = record[key];
  if (value !== undefined && typeof value !== 'string') {
    invalid(`${path} must be a string when present`);
  }
};

const stringArrayAt = (
  record: UnknownRecord,
  key: string,
  path = key,
): readonly string[] => {
  const value = record[key];
  if (
    !Array.isArray(value) ||
    value.some(item => typeof item !== 'string')
  ) {
    return invalid(`${path} must be an array of strings`);
  }
  return value;
};

const optionalStringArrayAt = (
  record: UnknownRecord,
  key: string,
): void => {
  const value = record[key];
  if (value !== undefined) stringArrayAt(record, key);
};

const nullableNonNegativeIntegerAt = (
  record: UnknownRecord,
  key: string,
  path: string,
): number | null => {
  if (record[key] === null) return null;
  return nonNegativeIntegerAt(record, key, path);
};

const validateReceiptFields = (
  receipt: UnknownRecord,
  version: ReceiptVersion,
): void => {
  rejectUnknownKeys(
    receipt,
    new Set([
      'receiptVersion',
      'id',
      'lawId',
      'lawKind',
      'description',
      'tier',
      'seed',
      'path',
      'shrinkCount',
      ...(version === 1 ? [] : ['shrink']),
      'world',
      'observations',
      'history',
      'transformations',
      'error',
      'environment',
      'createdAt',
      'replay',
      'tags',
      'covers',
      ...(version === 4 ? ['evidence'] : []),
    ]),
    'receipt',
  );
  stringAt(receipt, 'id');
  stringAt(receipt, 'lawId');
  const lawKind = stringAt(receipt, 'lawKind');
  if (!lawKinds.has(lawKind as LawKind)) {
    invalid(`lawKind "${lawKind}" is not supported`);
  }
  optionalStringAt(receipt, 'description');
  stringAt(receipt, 'tier');
  integerAt(receipt, 'seed');
  stringAt(receipt, 'path');
  nonNegativeIntegerAt(receipt, 'shrinkCount');
  for (const key of ['world', 'observations']) {
    if (!Object.hasOwn(receipt, key)) {
      invalid(`${key} is required`);
    }
  }
  const history = receipt.history;
  const historyEntries = Array.isArray(history)
    ? history
    : invalid('history must be an array');
  historyEntries.forEach((entry: unknown, index: number) => {
    recordAt(entry, `history[${index}]`);
  });
  optionalStringArrayAt(receipt, 'transformations');
  optionalStringArrayAt(receipt, 'tags');
  optionalStringArrayAt(receipt, 'covers');

  const error = recordAt(receipt.error, 'error');
  rejectUnknownKeys(
    error,
    new Set(['name', 'message', 'stack']),
    'error',
  );
  stringAt(error, 'name', 'error.name');
  stringAt(error, 'message', 'error.message');
  optionalStringAt(error, 'stack', 'error.stack');

  const environment = recordAt(
    receipt.environment,
    'environment',
  );
  for (const key of [
    'node',
    'platform',
    'arch',
    'ruleReplayVersion',
  ]) {
    stringAt(environment, key, `environment.${key}`);
  }
  const createdAt = stringAt(receipt, 'createdAt');
  if (Number.isNaN(Date.parse(createdAt))) {
    invalid('createdAt must be a valid timestamp');
  }
  stringAt(receipt, 'replay');
};

const validateStep = (
  value: unknown,
  path: string,
): ShrinkStep => {
  const step = recordAt(value, path);
  rejectUnknownKeys(
    step,
    new Set(['index', 'path', 'world']),
    path,
  );
  nonNegativeIntegerAt(step, 'index', `${path}.index`);
  if (
    step.path !== null &&
    (typeof step.path !== 'string' || step.path.length === 0)
  ) {
    invalid(`${path}.path must be a non-empty string or null`);
  }
  if (!Object.hasOwn(step, 'world')) {
    invalid(`${path}.world is required`);
  }
  return step as unknown as ShrinkStep;
};

const validateShrinkProvenance = (
  value: unknown,
  receipt: UnknownRecord,
): ShrinkProvenance => {
  const shrink = recordAt(value, 'shrink');
  rejectUnknownKeys(
    shrink,
    new Set([
      'source',
      'complete',
      'seed',
      'path',
      'count',
      'durationMs',
      'initial',
      'accepted',
      'final',
    ]),
    'shrink',
  );
  const source = stringAt(shrink, 'source', 'shrink.source');
  if (!provenanceSources.has(source)) {
    invalid(`shrink.source "${source}" is not supported`);
  }
  if (typeof shrink.complete !== 'boolean') {
    invalid('shrink.complete must be a boolean');
  }
  const seed = integerAt(shrink, 'seed', 'shrink.seed');
  const path = stringAt(shrink, 'path', 'shrink.path');
  const count = nonNegativeIntegerAt(
    shrink,
    'count',
    'shrink.count',
  );
  if (seed !== receipt.seed) invalid('shrink.seed must equal seed');
  if (path !== receipt.path) invalid('shrink.path must equal path');
  if (count !== receipt.shrinkCount) {
    invalid('shrink.count must equal shrinkCount');
  }
  if (
    shrink.durationMs !== null &&
    (typeof shrink.durationMs !== 'number' ||
      !Number.isFinite(shrink.durationMs) ||
      shrink.durationMs < 0)
  ) {
    invalid(
      'shrink.durationMs must be a non-negative finite number or null',
    );
  }

  const initial =
    shrink.initial === null
      ? null
      : validateStep(shrink.initial, 'shrink.initial');
  if (!Array.isArray(shrink.accepted)) {
    return invalid('shrink.accepted must be an array');
  }
  const accepted = shrink.accepted.map(
    (candidate: unknown, index: number) => {
      const step = validateStep(
        candidate,
        `shrink.accepted[${index}]`,
      );
      if (step.index !== index + 1) {
        invalid(
          `shrink.accepted[${index}].index must equal ${index + 1}`,
        );
      }
      return step;
    },
  );
  const final = validateStep(shrink.final, 'shrink.final');
  if (initial !== null && initial.index !== 0) {
    invalid('shrink.initial.index must equal 0');
  }
  if (final.index !== count) {
    invalid('shrink.final.index must equal shrink.count');
  }
  if (final.path !== path) {
    invalid('shrink.final.path must equal shrink.path');
  }
  if (
    shrink.complete &&
    (initial === null || accepted.length !== count)
  ) {
    invalid(
      'complete shrink provenance must contain the initial failure and every accepted shrink',
    );
  }
  return shrink as unknown as ShrinkProvenance;
};

const validateComplexity = (
  value: unknown,
  path: string,
): ComplexityMeasure => {
  const complexity = recordAt(value, path);
  const scalarFields = [
    'serializedBytes',
    'objectNodes',
    'collectionItems',
    'actionCount',
    'contenderCount',
    'eventCount',
    'transformationCount',
    'nonDefaultScalars',
  ] as const;
  rejectUnknownKeys(
    complexity,
    new Set([...scalarFields, 'domain']),
    path,
  );
  for (const key of scalarFields) {
    nonNegativeIntegerAt(
      complexity,
      key,
      `${path}.${key}`,
    );
  }
  const domain = recordAt(
    complexity.domain,
    `${path}.domain`,
  );
  for (const [key, count] of Object.entries(domain)) {
    if (
      !key.trim() ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      invalid(
        `${path}.domain must map visible labels to non-negative safe integers`,
      );
    }
  }
  return complexity as unknown as ComplexityMeasure;
};

const validateEvidence = (
  value: unknown,
  receipt: UnknownRecord,
): FindingEvidence => {
  const evidence = recordAt(value, 'evidence');
  rejectUnknownKeys(
    evidence,
    new Set([
      'failureIdentity',
      'errorDetails',
      'changedWorld',
      'sourceLocations',
      'stateTransitions',
      'shrink',
      'execution',
      'artifacts',
      'comparison',
      'display',
    ]),
    'evidence',
  );
  if (evidence.failureIdentity !== undefined) {
    const identity = recordAt(
      evidence.failureIdentity,
      'evidence.failureIdentity',
    );
    rejectUnknownKeys(
      identity,
      new Set([
        'lawId',
        'relation',
        'classification',
        'paths',
      ]),
      'evidence.failureIdentity',
    );
    if (
      visibleStringAt(
        identity,
        'lawId',
        'evidence.failureIdentity.lawId',
      ) !== receipt.lawId
    ) {
      invalid(
        'evidence.failureIdentity.lawId must equal lawId',
      );
    }
    visibleStringAt(
      identity,
      'relation',
      'evidence.failureIdentity.relation',
    );
    visibleStringAt(
      identity,
      'classification',
      'evidence.failureIdentity.classification',
    );
    stringArrayAt(
      identity,
      'paths',
      'evidence.failureIdentity.paths',
    );
  }

  const sourceLocations = evidence.sourceLocations;
  const sourceEntries = Array.isArray(sourceLocations)
    ? sourceLocations
    : invalid('evidence.sourceLocations must be an array');
  for (const [index, candidate] of sourceEntries.entries()) {
    const path = `evidence.sourceLocations[${index}]`;
    const source = recordAt(candidate, path);
    rejectUnknownKeys(
      source,
      new Set([
        'eventId',
        'file',
        'line',
        'column',
        'symbol',
      ]),
      path,
    );
    visibleStringAt(source, 'eventId', `${path}.eventId`);
    visibleStringAt(source, 'file', `${path}.file`);
    for (const key of ['line', 'column'] as const) {
      if (source[key] !== undefined) {
        const value = nonNegativeIntegerAt(
          source,
          key,
          `${path}.${key}`,
        );
        if (value < 1) invalid(`${path}.${key} must be positive`);
      }
    }
    optionalStringAt(source, 'symbol', `${path}.symbol`);
  }

  const stateTransitions = evidence.stateTransitions;
  const transitionEntries = Array.isArray(stateTransitions)
    ? stateTransitions
    : invalid('evidence.stateTransitions must be an array');
  for (const [index, candidate] of transitionEntries.entries()) {
    const path = `evidence.stateTransitions[${index}]`;
    const transition = recordAt(candidate, path);
    rejectUnknownKeys(
      transition,
      new Set([
        'eventId',
        'before',
        'after',
        'changedPaths',
      ]),
      path,
    );
    visibleStringAt(
      transition,
      'eventId',
      `${path}.eventId`,
    );
    stringArrayAt(
      transition,
      'changedPaths',
      `${path}.changedPaths`,
    );
  }

  const shrink = recordAt(evidence.shrink, 'evidence.shrink');
  rejectUnknownKeys(
    shrink,
    new Set([
      'attempted',
      'accepted',
      'rejectedDifferentFailure',
      'attempts',
      'originalComplexity',
      'minimalComplexity',
    ]),
    'evidence.shrink',
  );
  const attempted = nullableNonNegativeIntegerAt(
    shrink,
    'attempted',
    'evidence.shrink.attempted',
  );
  const accepted = nonNegativeIntegerAt(
    shrink,
    'accepted',
    'evidence.shrink.accepted',
  );
  if (accepted !== receipt.shrinkCount) {
    invalid('evidence.shrink.accepted must equal shrinkCount');
  }
  const rejected = nullableNonNegativeIntegerAt(
    shrink,
    'rejectedDifferentFailure',
    'evidence.shrink.rejectedDifferentFailure',
  );
  if (attempted !== null && attempted < accepted) {
    invalid(
      'evidence.shrink.attempted cannot be less than accepted',
    );
  }
  if (
    attempted !== null &&
    rejected !== null &&
    rejected > attempted
  ) {
    invalid(
      'evidence.shrink.rejectedDifferentFailure cannot exceed attempted',
    );
  }
  const attemptsValue = shrink.attempts;
  const attempts = Array.isArray(attemptsValue)
    ? attemptsValue
    : invalid('evidence.shrink.attempts must be an array');
  for (const [index, candidate] of attempts.entries()) {
    const path = `evidence.shrink.attempts[${index}]`;
    const attempt = recordAt(candidate, path);
    rejectUnknownKeys(
      attempt,
      new Set([
        'index',
        'outcome',
        'world',
        'failureIdentity',
      ]),
      path,
    );
    nonNegativeIntegerAt(
      attempt,
      'index',
      `${path}.index`,
    );
    if (
      attempt.outcome !== 'accepted' &&
      attempt.outcome !== 'no-violation' &&
      attempt.outcome !== 'different-failure'
    ) {
      invalid(
        `${path}.outcome must be accepted, no-violation, or different-failure`,
      );
    }
    if (!Object.hasOwn(attempt, 'world')) {
      invalid(`${path}.world is required`);
    }
    if (attempt.failureIdentity !== undefined) {
      const identity = recordAt(
        attempt.failureIdentity,
        `${path}.failureIdentity`,
      );
      rejectUnknownKeys(
        identity,
        new Set([
          'lawId',
          'relation',
          'classification',
          'paths',
        ]),
        `${path}.failureIdentity`,
      );
      if (
        visibleStringAt(
          identity,
          'lawId',
          `${path}.failureIdentity.lawId`,
        ) !== receipt.lawId
      ) {
        invalid(
          `${path}.failureIdentity.lawId must equal lawId`,
        );
      }
      visibleStringAt(
        identity,
        'relation',
        `${path}.failureIdentity.relation`,
      );
      visibleStringAt(
        identity,
        'classification',
        `${path}.failureIdentity.classification`,
      );
      stringArrayAt(
        identity,
        'paths',
        `${path}.failureIdentity.paths`,
      );
    }
  }
  if (attempted !== null && attempts.length !== attempted) {
    invalid(
      'evidence.shrink.attempts length must equal attempted',
    );
  }
  if (shrink.originalComplexity !== undefined) {
    validateComplexity(
      shrink.originalComplexity,
      'evidence.shrink.originalComplexity',
    );
  }
  if (shrink.minimalComplexity !== undefined) {
    validateComplexity(
      shrink.minimalComplexity,
      'evidence.shrink.minimalComplexity',
    );
  }

  const execution = recordAt(
    evidence.execution,
    'evidence.execution',
  );
  rejectUnknownKeys(
    execution,
    new Set([
      'requestedRuns',
      'executedCases',
      'successfulCases',
      'caseIndex',
      'runId',
      'plan',
      'tiers',
    ]),
    'evidence.execution',
  );
  for (const key of [
    'requestedRuns',
    'executedCases',
    'successfulCases',
    'caseIndex',
  ] as const) {
    nullableNonNegativeIntegerAt(
      execution,
      key,
      `evidence.execution.${key}`,
    );
  }
  if (execution.runId !== undefined) {
    const runId = visibleStringAt(
      execution,
      'runId',
      'evidence.execution.runId',
    );
    if (
      runId.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(runId)
    ) {
      invalid(
        'evidence.execution.runId must be a safe visible identifier of at most 128 characters',
      );
    }
  }
  optionalStringAt(
    execution,
    'plan',
    'evidence.execution.plan',
  );
  const executionTiers = execution.tiers;
  const tierEntries = Array.isArray(executionTiers)
    ? executionTiers
    : invalid('evidence.execution.tiers must be an array');
  let currentTierFailed = false;
  for (const [index, candidate] of tierEntries.entries()) {
    const path = `evidence.execution.tiers[${index}]`;
    const tier = recordAt(candidate, path);
    rejectUnknownKeys(
      tier,
      new Set([
        'tier',
        'status',
        'authoritative',
        'detail',
      ]),
      path,
    );
    const name = visibleStringAt(tier, 'tier', `${path}.tier`);
    const status = visibleStringAt(
      tier,
      'status',
      `${path}.status`,
    );
    if (!tierStatuses.has(status)) {
      invalid(`${path}.status "${status}" is not supported`);
    }
    if (typeof tier.authoritative !== 'boolean') {
      invalid(`${path}.authoritative must be a boolean`);
    }
    visibleStringAt(tier, 'detail', `${path}.detail`);
    if (name === receipt.tier && status === 'failed') {
      currentTierFailed = true;
    }
  }
  if (!currentTierFailed) {
    invalid(
      'evidence.execution.tiers must record the receipt tier as failed',
    );
  }

  const artifacts = evidence.artifacts;
  const artifactEntries = Array.isArray(artifacts)
    ? artifacts
    : invalid('evidence.artifacts must be an array');
  for (const [index, candidate] of artifactEntries.entries()) {
    const path = `evidence.artifacts[${index}]`;
    const artifact = recordAt(candidate, path);
    rejectUnknownKeys(
      artifact,
      new Set([
        'id',
        'type',
        'name',
        'path',
        'mediaType',
        'sha256',
      ]),
      path,
    );
    for (const key of ['id', 'type', 'name', 'path']) {
      visibleStringAt(artifact, key, `${path}.${key}`);
    }
    optionalStringAt(
      artifact,
      'mediaType',
      `${path}.mediaType`,
    );
    if (
      artifact.sha256 !== undefined &&
      (typeof artifact.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(artifact.sha256))
    ) {
      invalid(`${path}.sha256 must be a SHA-256 value`);
    }
  }

  const comparison = recordAt(
    evidence.comparison,
    'evidence.comparison',
  );
  rejectUnknownKeys(
    comparison,
    new Set(['normalisedPaths', 'omittedPaths']),
    'evidence.comparison',
  );
  for (const key of [
    'normalisedPaths',
    'omittedPaths',
  ] as const) {
    const paths = stringArrayAt(
      comparison,
      key,
      `evidence.comparison.${key}`,
    );
    if (
      paths.some(
        path => !path.trim() || path.trim() !== path,
      )
    ) {
      invalid(
        `evidence.comparison.${key} must contain visible unpadded paths`,
      );
    }
    if (new Set(paths).size !== paths.length) {
      invalid(
        `evidence.comparison.${key} contains duplicate paths`,
      );
    }
  }

  const display = recordAt(
    evidence.display,
    'evidence.display',
  );
  rejectUnknownKeys(
    display,
    new Set(['worldFields']),
    'evidence.display',
  );
  const worldFields = display.worldFields;
  const fieldEntries = Array.isArray(worldFields)
    ? worldFields
    : invalid('evidence.display.worldFields must be an array');
  for (const [index, candidate] of fieldEntries.entries()) {
    const path = `evidence.display.worldFields[${index}]`;
    const field = recordAt(candidate, path);
    rejectUnknownKeys(
      field,
      new Set(['path', 'singular', 'plural']),
      path,
    );
    if (typeof field.path !== 'string') {
      invalid(`${path}.path must be a string`);
    }
    visibleStringAt(
      field,
      'singular',
      `${path}.singular`,
    );
    visibleStringAt(field, 'plural', `${path}.plural`);
  }
  return evidence as unknown as FindingEvidence;
};

const migrateV1ToV3 = (legacy: ReceiptV1): ReceiptV3 => {
  const final: ShrinkStep = {
    index: legacy.shrinkCount,
    path: legacy.path,
    world: legacy.world,
  };
  const hadNoShrinking = legacy.shrinkCount === 0;
  return {
    ...legacy,
    receiptVersion: 3,
    shrink: {
      source: 'legacy-v1',
      complete: hadNoShrinking,
      seed: legacy.seed,
      path: legacy.path,
      count: legacy.shrinkCount,
      durationMs: null,
      initial: hadNoShrinking
        ? {
            index: 0,
            path: legacy.path,
            world: legacy.world,
          }
        : null,
      accepted: [],
      final,
    },
  };
};

const migrateV2ToV3 = (legacy: ReceiptV2): ReceiptV3 => ({
  ...legacy,
  receiptVersion: 3,
});

const migrateV3 = (legacy: ReceiptV3): Receipt => ({
  ...legacy,
  receiptVersion: CURRENT_RECEIPT_VERSION,
  evidence: {
    sourceLocations: [],
    stateTransitions: [],
    shrink: {
      attempted: null,
      accepted: legacy.shrinkCount,
      rejectedDifferentFailure: null,
      attempts: [],
    },
    execution: {
      requestedRuns: null,
      executedCases: null,
      successfulCases: null,
      caseIndex: null,
      tiers: [
        {
          tier: legacy.tier,
          status: 'failed',
          authoritative: false,
          detail:
            'The legacy receipt records this failure tier without structured promotion evidence.',
        },
      ],
    },
    artifacts: [],
    comparison: {
      normalisedPaths: [],
      omittedPaths: [],
    },
    display: {
      worldFields: [],
    },
  },
});

/**
 * Validates and migrates every explicitly supported receipt version.
 * Unknown future versions fail closed so replay never guesses at semantics.
 */
export const migrateReceipt = (value: unknown): Receipt => {
  const receipt = recordAt(value, 'receipt');
  const version = receipt.receiptVersion;
  if (
    version !== 1 &&
    version !== 2 &&
    version !== 3 &&
    version !== CURRENT_RECEIPT_VERSION
  ) {
    throw new RuleReplayConfigurationError(
      `Unsupported RuleReplay receipt version: ${String(version)}.`,
    );
  }

  validateReceiptFields(receipt, version);
  if (version === 1) {
    return migrateV3(
      migrateV1ToV3(receipt as unknown as ReceiptV1),
    );
  }
  validateShrinkProvenance(receipt.shrink, receipt);
  if (version === 2) {
    return migrateV3(
      migrateV2ToV3(receipt as unknown as ReceiptV2),
    );
  }
  if (version === 3) {
    return migrateV3(receipt as unknown as ReceiptV3);
  }
  validateEvidence(receipt.evidence, receipt);
  return receipt as unknown as Receipt;
};
