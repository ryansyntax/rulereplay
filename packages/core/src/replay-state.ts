import { randomUUID } from 'node:crypto';
import {
  chmod,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  join,
  resolve,
} from 'node:path';
import {
  RuleReplayConfigurationError,
} from './errors.js';
import {
  contentHash,
  stableStringify,
} from './hash.js';
import {
  failureIdentityMatches,
} from './finding-evidence.js';
import {
  redactReceiptValue,
} from './receipts.js';
import type {
  FailureIdentity,
  LawKind,
  LawRunResult,
  Receipt,
  TierName,
} from './types.js';

export const REPLAY_SUCCESS_VERSION = 1 as const;
export const REPLAY_SUCCESS_FILE = 'replay-success.json';
export const REPLAY_RESULT_VERSION = 1 as const;
export const REPLAY_RESULT_FILE = 'replay-result.json';
const FINDING_ID = /^RULEREPLAY-\d{4,}$/;
const SHA_256 = /^[a-f0-9]{64}$/;

export interface ReplaySuccess {
  readonly version: 1;
  readonly findingId: string;
  readonly receiptVersion: number;
  readonly receiptFingerprint: string;
  readonly lawId: string;
  readonly lawKind: LawKind;
  readonly tier: TierName;
  readonly seed: number;
  readonly path: string;
  readonly replayedAt: string;
  readonly runtime: {
    readonly node: string;
    readonly ruleReplayVersion: string;
  };
}

export type ReplayOutcome =
  | 'reproduced'
  | 'passed-after-repair'
  | 'failed-differently'
  | 'execution-error';

export interface ReplayResult {
  readonly version: 1;
  readonly findingId: string;
  readonly receiptVersion: number;
  readonly receiptFingerprint: string;
  readonly lawId: string;
  readonly lawKind: LawKind;
  readonly tier: TierName;
  readonly seed: number;
  readonly path: string;
  readonly outcome: ReplayOutcome;
  readonly replayedAt: string;
  readonly original: {
    readonly failureIdentity?: FailureIdentity;
    readonly error: {
      readonly name: string;
      readonly message: string;
    };
    readonly observations: unknown;
  };
  readonly observed: {
    readonly failureIdentity?: FailureIdentity;
    readonly error?: {
      readonly name: string;
      readonly message: string;
    };
    readonly observations: unknown;
    readonly history: readonly Record<string, unknown>[];
  };
  readonly environment: {
    readonly recorded: Readonly<Record<string, unknown>>;
    readonly current: Readonly<Record<string, unknown>>;
    readonly differences: readonly string[];
  };
  readonly runtime: {
    readonly node: string;
    readonly ruleReplayVersion: string;
  };
}

const replayStateError = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid RuleReplay replay-success evidence: ${message}.`,
  );
};

const visibleString = (
  value: unknown,
  field: string,
): string => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim() !== value
  ) {
    return replayStateError(
      `${field} must be a visible unpadded string`,
    );
  }
  return value;
};

const parseReplaySuccess = (
  value: unknown,
): ReplaySuccess => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return replayStateError('root must be an object');
  }
  const state = value as Record<string, unknown>;
  if (state.version !== REPLAY_SUCCESS_VERSION) {
    throw new RuleReplayConfigurationError(
      `Unsupported RuleReplay replay-success evidence version: ${String(state.version)}.`,
    );
  }
  const allowedKeys = new Set([
    'version',
    'findingId',
    'receiptVersion',
    'receiptFingerprint',
    'lawId',
    'lawKind',
    'tier',
    'seed',
    'path',
    'replayedAt',
    'runtime',
  ]);
  const unknownKey = Object.keys(state).find(
    key => !allowedKeys.has(key),
  );
  if (unknownKey) {
    replayStateError(`unexpected field "${unknownKey}"`);
  }
  const findingId = visibleString(
    state.findingId,
    'findingId',
  );
  if (!FINDING_ID.test(findingId)) {
    replayStateError('findingId is malformed');
  }
  if (
    !Number.isSafeInteger(state.receiptVersion) ||
    (state.receiptVersion as number) < 1
  ) {
    replayStateError(
      'receiptVersion must be a positive safe integer',
    );
  }
  const receiptFingerprint = visibleString(
    state.receiptFingerprint,
    'receiptFingerprint',
  );
  if (!SHA_256.test(receiptFingerprint)) {
    replayStateError(
      'receiptFingerprint must be a SHA-256 value',
    );
  }
  const lawId = visibleString(state.lawId, 'lawId');
  const lawKind = visibleString(
    state.lawKind,
    'lawKind',
  );
  if (
    ![
      'invariant',
      'metamorph',
      'parity',
      'atomic',
      'race',
    ].includes(lawKind)
  ) {
    replayStateError('lawKind is unsupported');
  }
  const tier = visibleString(state.tier, 'tier');
  if (!Number.isSafeInteger(state.seed)) {
    replayStateError('seed must be a safe integer');
  }
  if (typeof state.path !== 'string') {
    replayStateError('path must be a string');
  }
  const replayedAt = visibleString(
    state.replayedAt,
    'replayedAt',
  );
  if (Number.isNaN(Date.parse(replayedAt))) {
    replayStateError('replayedAt must be a timestamp');
  }
  const runtime =
    state.runtime &&
    typeof state.runtime === 'object' &&
    !Array.isArray(state.runtime)
      ? (state.runtime as Record<string, unknown>)
      : replayStateError('runtime must be an object');
  if (
    Object.keys(runtime).some(
      key =>
        key !== 'node' && key !== 'ruleReplayVersion',
    )
  ) {
    replayStateError('runtime contains unexpected fields');
  }
  const node = visibleString(runtime.node, 'runtime.node');
  const ruleReplayVersion = visibleString(
    runtime.ruleReplayVersion,
    'runtime.ruleReplayVersion',
  );
  return Object.freeze({
    version: REPLAY_SUCCESS_VERSION,
    findingId,
    receiptVersion: state.receiptVersion as number,
    receiptFingerprint,
    lawId,
    lawKind: lawKind as LawKind,
    tier,
    seed: state.seed as number,
    path: state.path as string,
    replayedAt,
    runtime: Object.freeze({
      node,
      ruleReplayVersion,
    }),
  });
};

export const replaySuccessFingerprint = (
  receipt: Receipt,
): string => contentHash(receipt);

export const replaySuccessMatches = (
  receipt: Receipt,
  evidence: ReplaySuccess,
): boolean =>
  evidence.findingId === receipt.id &&
  evidence.receiptVersion === receipt.receiptVersion &&
  evidence.receiptFingerprint ===
    replaySuccessFingerprint(receipt) &&
  evidence.lawId === receipt.lawId &&
  evidence.lawKind === receipt.lawKind &&
  evidence.tier === receipt.tier &&
  evidence.seed === receipt.seed &&
  evidence.path === receipt.path;

export const readReplaySuccess = async (
  path: string,
): Promise<ReplaySuccess> => {
  const resolved = resolve(path);
  const source = await readFile(resolved, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid RuleReplay replay-success JSON at "${resolved}".`,
      { cause: error },
    );
  }
  return parseReplaySuccess(value);
};

export const writeReplaySuccess = async (options: {
  findingDirectory: string;
  receipt: Receipt;
  ruleReplayVersion: string;
  now?: () => Date;
}): Promise<{
  readonly path: string;
  readonly evidence: ReplaySuccess;
}> => {
  const findingDirectory = resolve(
    options.findingDirectory,
  );
  if (
    !FINDING_ID.test(options.receipt.id) ||
    basename(findingDirectory) !== options.receipt.id
  ) {
    throw new RuleReplayConfigurationError(
      'Replay-success evidence must be written inside the matching finding directory.',
    );
  }
  const now = options.now?.() ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'Replay-success evidence clock returned an invalid date.',
    );
  }
  const evidence = parseReplaySuccess({
    version: REPLAY_SUCCESS_VERSION,
    findingId: options.receipt.id,
    receiptVersion: options.receipt.receiptVersion,
    receiptFingerprint: replaySuccessFingerprint(
      options.receipt,
    ),
    lawId: options.receipt.lawId,
    lawKind: options.receipt.lawKind,
    tier: options.receipt.tier,
    seed: options.receipt.seed,
    path: options.receipt.path,
    replayedAt: now.toISOString(),
    runtime: {
      node: process.version,
      ruleReplayVersion: options.ruleReplayVersion,
    },
  });
  const path = join(
    findingDirectory,
    REPLAY_SUCCESS_FILE,
  );
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      `${stableStringify(evidence, 2)}\n`,
      {
        encoding: 'utf8',
        mode: 0o600,
      },
    );
    await rename(temporary, path);
    await chmod(path, 0o600);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return {
    path,
    evidence,
  };
};

const replayResultError = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid RuleReplay replay-result evidence: ${message}.`,
  );
};

const parseFailureIdentity = (
  value: unknown,
  path: string,
): FailureIdentity | undefined => {
  if (value === undefined) return undefined;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return replayResultError(`${path} must be an object`);
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      key =>
        ![
          'lawId',
          'relation',
          'classification',
          'paths',
        ].includes(key),
    )
  ) {
    replayResultError(`${path} contains unexpected fields`);
  }
  const lawId = visibleString(record.lawId, `${path}.lawId`);
  const relation = visibleString(
    record.relation,
    `${path}.relation`,
  );
  const classification = visibleString(
    record.classification,
    `${path}.classification`,
  );
  if (
    !Array.isArray(record.paths) ||
    record.paths.some(item => typeof item !== 'string')
  ) {
    replayResultError(`${path}.paths must be an array of strings`);
  }
  return Object.freeze({
    lawId,
    relation,
    classification,
    paths: Object.freeze([...(record.paths as string[])]),
  });
};

const parseReplayError = (
  value: unknown,
  path: string,
): { readonly name: string; readonly message: string } => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return replayResultError(`${path} must be an object`);
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      key => key !== 'name' && key !== 'message',
    )
  ) {
    replayResultError(`${path} contains unexpected fields`);
  }
  return Object.freeze({
    name: visibleString(record.name, `${path}.name`),
    message: visibleString(
      record.message,
      `${path}.message`,
    ),
  });
};

const parseEnvironmentRecord = (
  value: unknown,
  path: string,
): Readonly<Record<string, unknown>> => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return replayResultError(`${path} must be an object`);
  }
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      item !== null &&
      typeof item !== 'string' &&
      typeof item !== 'number' &&
      typeof item !== 'boolean'
    ) {
      replayResultError(
        `${path}.${key} must be a scalar value`,
      );
    }
    output[key] = item;
  }
  return Object.freeze(output);
};

const parseReplayResult = (
  value: unknown,
): ReplayResult => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return replayResultError('root must be an object');
  }
  const state = value as Record<string, unknown>;
  const allowed = new Set([
    'version',
    'findingId',
    'receiptVersion',
    'receiptFingerprint',
    'lawId',
    'lawKind',
    'tier',
    'seed',
    'path',
    'outcome',
    'replayedAt',
    'original',
    'observed',
    'environment',
    'runtime',
  ]);
  const unknown = Object.keys(state).find(
    key => !allowed.has(key),
  );
  if (unknown) replayResultError(`unexpected field "${unknown}"`);
  if (state.version !== REPLAY_RESULT_VERSION) {
    throw new RuleReplayConfigurationError(
      `Unsupported RuleReplay replay-result evidence version: ${String(
        state.version,
      )}.`,
    );
  }
  const findingId = visibleString(
    state.findingId,
    'findingId',
  );
  if (!FINDING_ID.test(findingId)) {
    replayResultError('findingId is malformed');
  }
  if (
    !Number.isSafeInteger(state.receiptVersion) ||
    (state.receiptVersion as number) < 1
  ) {
    replayResultError(
      'receiptVersion must be a positive safe integer',
    );
  }
  const receiptFingerprint = visibleString(
    state.receiptFingerprint,
    'receiptFingerprint',
  );
  if (!SHA_256.test(receiptFingerprint)) {
    replayResultError(
      'receiptFingerprint must be a SHA-256 value',
    );
  }
  const lawId = visibleString(state.lawId, 'lawId');
  const lawKind = visibleString(state.lawKind, 'lawKind');
  if (!lawKindsForReplay.has(lawKind)) {
    replayResultError('lawKind is unsupported');
  }
  const tier = visibleString(state.tier, 'tier');
  if (!Number.isSafeInteger(state.seed)) {
    replayResultError('seed must be a safe integer');
  }
  if (typeof state.path !== 'string') {
    replayResultError('path must be a string');
  }
  const outcome = visibleString(state.outcome, 'outcome');
  if (
    ![
      'reproduced',
      'passed-after-repair',
      'failed-differently',
      'execution-error',
    ].includes(outcome)
  ) {
    replayResultError('outcome is unsupported');
  }
  const replayedAt = visibleString(
    state.replayedAt,
    'replayedAt',
  );
  if (Number.isNaN(Date.parse(replayedAt))) {
    replayResultError('replayedAt must be a timestamp');
  }
  const original =
    state.original &&
    typeof state.original === 'object' &&
    !Array.isArray(state.original)
      ? (state.original as Record<string, unknown>)
      : replayResultError('original must be an object');
  if (
    Object.keys(original).some(
      key =>
        ![
          'failureIdentity',
          'error',
          'observations',
        ].includes(key),
    ) ||
    !Object.hasOwn(original, 'observations')
  ) {
    replayResultError(
      'original contains unexpected or missing fields',
    );
  }
  const observed =
    state.observed &&
    typeof state.observed === 'object' &&
    !Array.isArray(state.observed)
      ? (state.observed as Record<string, unknown>)
      : replayResultError('observed must be an object');
  if (
    Object.keys(observed).some(
      key =>
        ![
          'failureIdentity',
          'error',
          'observations',
          'history',
        ].includes(key),
    ) ||
    !Object.hasOwn(observed, 'observations') ||
    !Array.isArray(observed.history) ||
    observed.history.some(
      item =>
        !item ||
        typeof item !== 'object' ||
        Array.isArray(item),
    )
  ) {
    replayResultError(
      'observed contains unexpected or missing fields',
    );
  }
  const environment =
    state.environment &&
    typeof state.environment === 'object' &&
    !Array.isArray(state.environment)
      ? (state.environment as Record<string, unknown>)
      : replayResultError('environment must be an object');
  if (
    Object.keys(environment).some(
      key =>
        !['recorded', 'current', 'differences'].includes(
          key,
        ),
    ) ||
    !Array.isArray(environment.differences) ||
    environment.differences.some(
      item => typeof item !== 'string',
    )
  ) {
    replayResultError('environment is malformed');
  }
  const runtime =
    state.runtime &&
    typeof state.runtime === 'object' &&
    !Array.isArray(state.runtime)
      ? (state.runtime as Record<string, unknown>)
      : replayResultError('runtime must be an object');
  if (
    Object.keys(runtime).some(
      key =>
        key !== 'node' && key !== 'ruleReplayVersion',
    )
  ) {
    replayResultError('runtime contains unexpected fields');
  }
  const originalIdentity = parseFailureIdentity(
    original.failureIdentity,
    'original.failureIdentity',
  );
  const observedIdentity = parseFailureIdentity(
    observed.failureIdentity,
    'observed.failureIdentity',
  );
  return Object.freeze({
    version: REPLAY_RESULT_VERSION,
    findingId,
    receiptVersion: state.receiptVersion as number,
    receiptFingerprint,
    lawId,
    lawKind: lawKind as LawKind,
    tier,
    seed: state.seed as number,
    path: state.path as string,
    outcome: outcome as ReplayOutcome,
    replayedAt,
    original: Object.freeze({
      ...(originalIdentity
        ? { failureIdentity: originalIdentity }
        : {}),
      error: parseReplayError(
        original.error,
        'original.error',
      ),
      observations: original.observations,
    }),
    observed: Object.freeze({
      ...(observedIdentity
        ? { failureIdentity: observedIdentity }
        : {}),
      ...(observed.error === undefined
        ? {}
        : {
            error: parseReplayError(
              observed.error,
              'observed.error',
            ),
          }),
      observations: observed.observations,
      history: Object.freeze(
        observed.history as Record<string, unknown>[],
      ),
    }),
    environment: Object.freeze({
      recorded: parseEnvironmentRecord(
        environment.recorded,
        'environment.recorded',
      ),
      current: parseEnvironmentRecord(
        environment.current,
        'environment.current',
      ),
      differences: Object.freeze([
        ...(environment.differences as string[]),
      ]),
    }),
    runtime: Object.freeze({
      node: visibleString(runtime.node, 'runtime.node'),
      ruleReplayVersion: visibleString(
        runtime.ruleReplayVersion,
        'runtime.ruleReplayVersion',
      ),
    }),
  });
};

const lawKindsForReplay = new Set([
  'invariant',
  'metamorph',
  'parity',
  'atomic',
  'race',
]);

const ENVIRONMENT_KEYS = new Set([
  'node',
  'platform',
  'arch',
  'ruleReplayVersion',
  'packageVersion',
  'schemaHash',
  'migrationHash',
  'adapter',
  'serverVersion',
  'postgresVersion',
  'mysqlVersion',
  'browserName',
  'browserVersion',
  'routeHandlers',
  'serverActions',
  'browserAuthorities',
]);

const environmentSnapshot = (
  environment: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(environment)
        .filter(
          ([key, value]) =>
            ENVIRONMENT_KEYS.has(key) &&
            (value === null ||
              typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean'),
        )
        .sort(([left], [right]) =>
          left.localeCompare(right),
        ),
    ),
  );

const compareEnvironments = (
  recorded: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
): readonly string[] => {
  const keys = [
    ...new Set([
      ...Object.keys(recorded),
      ...Object.keys(current),
    ]),
  ].sort();
  return Object.freeze(
    keys.flatMap(key =>
      stableStringify(recorded[key]) ===
      stableStringify(current[key])
        ? []
        : [
            `${key}: recorded ${stableStringify(
              recorded[key],
            )}; current ${stableStringify(
              current[key],
            )}`,
          ],
    ),
  );
};

export const replayResultMatches = (
  receipt: Receipt,
  evidence: ReplayResult,
): boolean =>
  evidence.findingId === receipt.id &&
  evidence.receiptVersion === receipt.receiptVersion &&
  evidence.receiptFingerprint ===
    replaySuccessFingerprint(receipt) &&
  evidence.lawId === receipt.lawId &&
  evidence.lawKind === receipt.lawKind &&
  evidence.tier === receipt.tier &&
  evidence.seed === receipt.seed &&
  evidence.path === receipt.path;

export const readReplayResult = async (
  path: string,
): Promise<ReplayResult> => {
  const resolved = resolve(path);
  const source = await readFile(resolved, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid RuleReplay replay-result JSON at "${resolved}".`,
      { cause: error },
    );
  }
  return parseReplayResult(value);
};

const replayOutcome = (
  receipt: Receipt,
  result: LawRunResult,
): ReplayOutcome => {
  if (result.status === 'passed' || result.status === 'cached') {
    return 'passed-after-repair';
  }
  if (result.status !== 'failed' || !result.finding) {
    return 'execution-error';
  }
  const original = receipt.evidence.failureIdentity;
  const observed =
    result.finding.receipt.evidence.failureIdentity;
  return original &&
    observed &&
    failureIdentityMatches(original, observed)
    ? 'reproduced'
    : 'failed-differently';
};

export const writeReplayResult = async (options: {
  readonly findingDirectory: string;
  readonly receipt: Receipt;
  readonly result: LawRunResult;
  readonly ruleReplayVersion: string;
  readonly redact?: readonly string[];
  readonly now?: () => Date;
}): Promise<{
  readonly path: string;
  readonly evidence: ReplayResult;
}> => {
  const findingDirectory = resolve(
    options.findingDirectory,
  );
  if (
    !FINDING_ID.test(options.receipt.id) ||
    basename(findingDirectory) !== options.receipt.id
  ) {
    throw new RuleReplayConfigurationError(
      'Replay-result evidence must be written inside the matching finding directory.',
    );
  }
  const now = options.now?.() ?? new Date();
  if (Number.isNaN(now.getTime())) {
    throw new RuleReplayConfigurationError(
      'Replay-result evidence clock returned an invalid date.',
    );
  }
  const observedReceipt =
    options.result.status === 'failed'
      ? options.result.finding?.receipt
      : undefined;
  const currentEnvironment = environmentSnapshot(
    options.result.environment ??
      observedReceipt?.environment ?? {
        node: process.version,
        ruleReplayVersion: options.ruleReplayVersion,
      },
  );
  const recordedEnvironment = environmentSnapshot(
    options.receipt.environment,
  );
  const candidate = redactReceiptValue(
    {
      version: REPLAY_RESULT_VERSION,
      findingId: options.receipt.id,
      receiptVersion: options.receipt.receiptVersion,
      receiptFingerprint: replaySuccessFingerprint(
        options.receipt,
      ),
      lawId: options.receipt.lawId,
      lawKind: options.receipt.lawKind,
      tier: options.receipt.tier,
      seed: options.receipt.seed,
      path: options.receipt.path,
      outcome: replayOutcome(
        options.receipt,
        options.result,
      ),
      replayedAt: now.toISOString(),
      original: {
        ...(options.receipt.evidence.failureIdentity
          ? {
              failureIdentity:
                options.receipt.evidence.failureIdentity,
            }
          : {}),
        error: {
          name: options.receipt.error.name,
          message: options.receipt.error.message,
        },
        observations: options.receipt.observations,
      },
      observed: {
        ...(observedReceipt?.evidence.failureIdentity
          ? {
              failureIdentity:
                observedReceipt.evidence.failureIdentity,
            }
          : {}),
        ...(observedReceipt
          ? {
              error: {
                name: observedReceipt.error.name,
                message: observedReceipt.error.message,
              },
            }
          : {}),
        observations:
          observedReceipt?.observations ??
          options.result.caseResult?.observations ??
          null,
        history:
          observedReceipt?.history ??
          options.result.caseResult?.history ??
          [],
      },
      environment: {
        recorded: recordedEnvironment,
        current: currentEnvironment,
        differences: compareEnvironments(
          recordedEnvironment,
          currentEnvironment,
        ),
      },
      runtime: {
        node: process.version,
        ruleReplayVersion: options.ruleReplayVersion,
      },
    },
    options.redact ?? [],
  );
  const evidence = parseReplayResult(candidate);
  const path = join(
    findingDirectory,
    REPLAY_RESULT_FILE,
  );
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      `${stableStringify(evidence, 2)}\n`,
      {
        encoding: 'utf8',
        mode: 0o600,
      },
    );
    await rename(temporary, path);
    await chmod(path, 0o600);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return { path, evidence };
};
