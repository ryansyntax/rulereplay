import {
  createHash,
} from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {
  join,
  resolve,
} from 'node:path';
import {
  performance,
} from 'node:perf_hooks';
import {
  runVerificationCommand,
} from './command.js';
import {
  existingPathWithinRepository,
} from './repository-scope.js';
import type {
  MutationAssurance,
  MutationAssuranceCheck,
  MutationAssuranceCheckResult,
} from './types.js';

const MUTATION_ID = /^[a-z0-9][a-z0-9._-]*$/;
const MAX_MUTATION_CHECKS = 100;
const MAX_MUTATION_FILE_BYTES = 5_000_000;
const MAX_REPLACEMENT_BYTES = 1_000_000;

const sha256 = (
  content: string | Uint8Array,
): string =>
  createHash('sha256').update(content).digest('hex');

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isMissing = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT',
  );

const validateCheck = (
  check: MutationAssuranceCheck,
): void => {
  if (!MUTATION_ID.test(check.id)) {
    throw new TypeError(
      `Mutation assurance id "${check.id}" must use lowercase product language.`,
    );
  }
  if (!MUTATION_ID.test(check.lawId)) {
    throw new TypeError(
      `Mutation assurance lawId "${check.lawId}" is invalid.`,
    );
  }
  if (!check.file.trim() || check.file.trim() !== check.file) {
    throw new TypeError(
      `Mutation assurance "${check.id}" requires a visible unpadded file.`,
    );
  }
  if (!check.find || check.find === check.replace) {
    throw new TypeError(
      `Mutation assurance "${check.id}" requires different non-empty find and replace text.`,
    );
  }
  if (
    Buffer.byteLength(check.find) >
      MAX_REPLACEMENT_BYTES ||
    Buffer.byteLength(check.replace) >
      MAX_REPLACEMENT_BYTES
  ) {
    throw new TypeError(
      `Mutation assurance "${check.id}" find and replace text must each be at most ${MAX_REPLACEMENT_BYTES} bytes.`,
    );
  }
  if (!check.command.command.trim()) {
    throw new TypeError(
      `Mutation assurance "${check.id}" requires a command.`,
    );
  }
  if (
    check.failureOutputIncludes?.some(
      value => !value.trim(),
    )
  ) {
    throw new TypeError(
      `Mutation assurance "${check.id}" contains an empty expected output fragment.`,
    );
  }
};

const restoreOriginal = async (
  path: string,
  original: Buffer,
  mode: number,
): Promise<boolean> => {
  try {
    const current = await lstat(path);
    if (current.isSymbolicLink()) {
      await unlink(path);
    } else if (
      current.isFile() &&
      current.nlink > 1
    ) {
      await unlink(path);
    } else if (!current.isFile()) {
      throw new Error(
        'Mutation target is no longer a regular file.',
      );
    } else {
      const currentContent = await readFile(path);
      if (currentContent.equals(original)) {
        await chmod(path, mode);
        return true;
      }
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  await writeFile(path, original, { mode });
  await chmod(path, mode);
  const restored = await readFile(path);
  return restored.equals(original);
};

const inconclusive = (
  input: Omit<
    MutationAssuranceCheckResult,
    'status' | 'restored'
  > & {
    restored?: boolean;
  },
): MutationAssuranceCheckResult => ({
  ...input,
  status: 'inconclusive',
  restored: input.restored ?? true,
});

export const runMutationAssuranceCheck = async (
  check: MutationAssuranceCheck,
  options: {
    repository: string;
    env?: NodeJS.ProcessEnv;
  },
): Promise<MutationAssuranceCheckResult> => {
  validateCheck(check);
  const startedAt = performance.now();
  const repository = resolve(options.repository);
  const target = await existingPathWithinRepository(
    repository,
    check.file,
    `Mutation assurance "${check.id}" file`,
  );
  if (!target) {
    return inconclusive({
      id: check.id,
      lawId: check.lawId,
      file: check.file,
      reason: 'Mutation target does not exist.',
      durationMs: performance.now() - startedAt,
    });
  }
  const lockDirectory = join(
    repository,
    '.rulereplay',
    'mutations',
  );
  await mkdir(lockDirectory, {
    recursive: true,
    mode: 0o700,
  });
  await chmod(lockDirectory, 0o700);
  const lockPath = join(
    lockDirectory,
    `${sha256(target.relative).slice(0, 24)}.lock`,
  );
  let lock;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    return inconclusive({
      id: check.id,
      lawId: check.lawId,
      file: target.relative,
      reason:
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'EEXIST'
          ? 'Another mutation assurance check owns this file.'
          : `Could not acquire mutation lock: ${messageOf(error)}`,
      durationMs: performance.now() - startedAt,
    });
  }

  let original: Buffer | undefined;
  let originalMode: number | undefined;
  let mutationAttempted = false;
  let result:
    | MutationAssuranceCheckResult
    | undefined;
  try {
    const metadata = await lstat(target.path);
    if (!metadata.isFile()) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason: 'Mutation target is not a regular file.',
        durationMs: performance.now() - startedAt,
      });
    }
    if (metadata.nlink > 1) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason:
          'Mutation target has multiple hard links and cannot be changed safely.',
        durationMs: performance.now() - startedAt,
      });
    }
    originalMode = metadata.mode & 0o777;
    original = await readFile(target.path);
    if (original.byteLength > MAX_MUTATION_FILE_BYTES) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason: `Mutation target exceeds the ${MAX_MUTATION_FILE_BYTES}-byte safety bound.`,
        durationMs: performance.now() - startedAt,
      });
    }
    const source = original.toString('utf8');
    if (!Buffer.from(source, 'utf8').equals(original)) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason: 'Mutation target is not valid UTF-8.',
        durationMs: performance.now() - startedAt,
      });
    }
    const occurrence = source.indexOf(check.find);
    if (
      occurrence < 0 ||
      source.indexOf(
        check.find,
        occurrence + check.find.length,
      ) >= 0
    ) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason:
          occurrence < 0
            ? 'Mutation find text was not present.'
            : 'Mutation find text was not unique.',
        originalHash: sha256(original),
        durationMs: performance.now() - startedAt,
      });
    }

    const baseline = await runVerificationCommand(
      check.command,
      {
        repository,
        env: options.env,
      },
    );
    if (baseline.status !== 'passed') {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason:
          'Focused law command did not pass before mutation.',
        originalHash: sha256(original),
        baseline,
        durationMs: performance.now() - startedAt,
      });
    }
    const afterBaseline = await readFile(target.path);
    if (!afterBaseline.equals(original)) {
      return inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason:
          'Focused baseline command changed the mutation target.',
        originalHash: sha256(original),
        baseline,
        durationMs: performance.now() - startedAt,
      });
    }

    const mutatedSource = `${source.slice(
      0,
      occurrence,
    )}${check.replace}${source.slice(
      occurrence + check.find.length,
    )}`;
    const mutated = Buffer.from(mutatedSource, 'utf8');
    mutationAttempted = true;
    await writeFile(target.path, mutated);
    const applied = await readFile(target.path);
    if (!applied.equals(mutated)) {
      result = inconclusive({
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        reason:
          'Mutation target did not match the requested mutation after writing.',
        originalHash: sha256(original),
        mutatedHash: sha256(mutated),
        baseline,
        durationMs: performance.now() - startedAt,
        restored: false,
      });
    } else {
      const mutation = await runVerificationCommand(
        check.command,
        {
          repository,
          env: options.env,
        },
      );
      const afterMutation = await readFile(
        target.path,
      ).catch(() => undefined);
      const sourceChanged =
        !afterMutation ||
        !afterMutation.equals(mutated);
      const expectedOutput = [
        check.lawId,
        ...(check.failureOutputIncludes ?? []),
      ];
      const output = `${mutation.stdout}\n${mutation.stderr}`;
      const detected =
        mutation.status === 'failed' &&
        mutation.exitCode !== null &&
        mutation.signal === null &&
        expectedOutput.every(fragment =>
          output.includes(fragment),
        );
      const status: MutationAssuranceCheckResult['status'] =
        detected
          ? 'killed'
          : mutation.status === 'passed'
            ? 'survived'
            : 'inconclusive';
      const reason = sourceChanged
        ? 'Focused mutation command changed the mutation target.'
        : detected
          ? undefined
          : mutation.status === 'passed'
            ? 'Affected law passed while the defect was present.'
            : mutation.status === 'timed-out'
              ? 'Focused mutation command timed out.'
              : 'Failure output did not prove that the affected law detected the mutation.';
      result = {
        id: check.id,
        lawId: check.lawId,
        file: target.relative,
        status: sourceChanged ? 'inconclusive' : status,
        ...(reason ? { reason } : {}),
        originalHash: sha256(original),
        mutatedHash: sha256(mutated),
        restored: false,
        durationMs: performance.now() - startedAt,
        baseline,
        mutation,
      };
    }
  } catch (error) {
    result = inconclusive({
      id: check.id,
      lawId: check.lawId,
      file: target.relative,
      reason: `Mutation assurance could not complete: ${messageOf(error)}`,
      ...(original
        ? { originalHash: sha256(original) }
        : {}),
      durationMs: performance.now() - startedAt,
      restored: !mutationAttempted,
    });
  } finally {
    if (
      mutationAttempted &&
      original &&
      originalMode !== undefined
    ) {
      try {
        const restored = await restoreOriginal(
          target.path,
          original,
          originalMode,
        );
        if (!result) {
          result = inconclusive({
            id: check.id,
            lawId: check.lawId,
            file: target.relative,
            reason:
              'Mutation assurance ended without a result.',
            originalHash: sha256(original),
            durationMs:
              performance.now() - startedAt,
            restored,
          });
        } else if (!restored) {
          result = {
            ...result,
            status: 'restoration-failed',
            reason:
              'Mutation target did not match its original bytes after restoration.',
            restored: false,
            durationMs:
              performance.now() - startedAt,
          };
        } else {
          result = {
            ...result,
            restored: true,
            durationMs:
              performance.now() - startedAt,
          };
        }
      } catch (error) {
        result = {
          ...(result ??
            inconclusive({
              id: check.id,
              lawId: check.lawId,
              file: target.relative,
              durationMs:
                performance.now() - startedAt,
              restored: false,
            })),
          status: 'restoration-failed',
          reason: `Restoring the mutation target failed: ${messageOf(error)}`,
          restored: false,
          durationMs:
            performance.now() - startedAt,
        };
      }
    }
    const cleanupErrors: unknown[] = [];
    await lock.close().catch(error => {
      cleanupErrors.push(error);
    });
    await unlink(lockPath).catch(error => {
      if (!isMissing(error)) cleanupErrors.push(error);
    });
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        cleanupErrors,
        `Mutation assurance "${check.id}" could not release its ownership lock.`,
      );
    }
  }

  return (
    result ??
    inconclusive({
      id: check.id,
      lawId: check.lawId,
      file: target.relative,
      reason: 'Mutation assurance ended without a result.',
      durationMs: performance.now() - startedAt,
    })
  );
};

export const runMutationAssurance = async (
  checks: readonly MutationAssuranceCheck[],
  options: {
    repository: string;
    env?: NodeJS.ProcessEnv;
    stopOnFailure?: boolean;
  },
): Promise<MutationAssurance> => {
  if (checks.length === 0) {
    return {
      required: true,
      ok: false,
      checks: [],
      reason:
        'Repair acceptance requires at least one scoped mutation assurance check.',
    };
  }
  if (checks.length > MAX_MUTATION_CHECKS) {
    throw new TypeError(
      `Mutation assurance accepts at most ${MAX_MUTATION_CHECKS} checks per repair.`,
    );
  }
  const ids = checks.map(check => check.id);
  const duplicate = ids.find(
    (id, index) => ids.indexOf(id) !== index,
  );
  if (duplicate) {
    throw new TypeError(
      `Duplicate mutation assurance id: ${duplicate}`,
    );
  }
  checks.forEach(validateCheck);

  const results: MutationAssuranceCheckResult[] = [];
  for (const check of checks) {
    const result = await runMutationAssuranceCheck(
      check,
      options,
    );
    results.push(result);
    if (
      result.status === 'restoration-failed' ||
      (options.stopOnFailure !== false &&
        result.status !== 'killed')
    ) {
      break;
    }
  }
  return {
    required: true,
    ok:
      results.length === checks.length &&
      results.every(
        result =>
          result.status === 'killed' &&
          result.restored,
      ),
    checks: Object.freeze(results),
  };
};
