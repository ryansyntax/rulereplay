import {
  readFile,
} from 'node:fs/promises';
import {
  resolve,
} from 'node:path';
import {
  stableStringify,
} from '@rulereplay/core';
import {
  runVerificationCommand,
} from './command.js';
import {
  runMutationAssurance,
} from './mutation.js';
import {
  writePrivateFile,
} from './private-files.js';
import {
  outputPathWithinRepository,
} from './repository-scope.js';
import type {
  RepairVerification,
  MutationAssuranceCheck,
  VerificationCommand,
  VerificationCommandResult,
} from './types.js';

export const defaultVerificationCommands = async (
  repository: string,
  options: {
    finding?: string;
  } = {},
): Promise<VerificationCommand[]> => {
  const packageJson = JSON.parse(
    await readFile(
      resolve(repository, 'package.json'),
      'utf8',
    ),
  ) as {
    scripts?: Record<string, string>;
  };
  const commands: VerificationCommand[] = [];
  if (options.finding) {
    commands.push({
      command: 'npx',
      args: [
        '--no-install',
        'rulereplay',
        'replay',
        options.finding,
      ],
      label: `Replay ${options.finding}`,
    });
  }
  if (packageJson.scripts?.verify) {
    commands.push({
      command: 'npm',
      args: ['run', 'verify'],
      label: 'Repository verification',
    });
    return commands;
  }
  for (const script of ['typecheck', 'test', 'build']) {
    if (packageJson.scripts?.[script]) {
      commands.push({
        command: 'npm',
        args: ['run', script],
        label: `npm run ${script}`,
      });
    }
  }
  return commands;
};

export interface VerifyRepairOptions {
  repository: string;
  finding?: string;
  commands?: readonly VerificationCommand[];
  env?: NodeJS.ProcessEnv;
  stopOnFailure?: boolean;
  reportPath?: string | false;
  /**
   * Required for finding-scoped repair acceptance. Each focused law command
   * must pass before mutation and detect its exact scoped defect afterward.
   */
  mutations?: readonly MutationAssuranceCheck[];
}

export const verifyRepair = async (
  options: VerifyRepairOptions,
): Promise<RepairVerification> => {
  const repository = resolve(options.repository);
  const commands =
    options.commands ??
    (await defaultVerificationCommands(repository, {
      finding: options.finding,
    }));
  const startedAt = new Date().toISOString();
  const mutationRequired =
    options.finding !== undefined ||
    options.mutations !== undefined;
  const mutationAssurance = mutationRequired
    ? await runMutationAssurance(
        options.mutations ?? [],
        {
          repository,
          env: options.env,
          stopOnFailure: options.stopOnFailure,
        },
      )
    : undefined;
  const results: VerificationCommandResult[] = [];
  const restorationFailed =
    mutationAssurance?.checks.some(
      check =>
        check.status === 'restoration-failed' ||
        !check.restored,
    ) ?? false;
  if (
    !restorationFailed &&
    (mutationAssurance?.ok !== false ||
      options.stopOnFailure === false)
  ) {
    for (const command of commands) {
      const result = await runVerificationCommand(command, {
        repository,
        env: options.env,
      });
      results.push(result);
      if (
        options.stopOnFailure !== false &&
        result.status !== 'passed'
      ) {
        break;
      }
    }
  }
  const acceptanceFailures: string[] = [];
  if (mutationRequired && mutationAssurance?.ok !== true) {
    acceptanceFailures.push(
      mutationAssurance?.reason ??
        'Every scoped mutation must be killed and restored before repair acceptance.',
    );
  }
  if (
    options.finding !== undefined &&
    commands.length === 0
  ) {
    acceptanceFailures.push(
      'Finding-scoped repair acceptance requires at least one final verification command.',
    );
  }
  if (
    results.length !== commands.length ||
    results.some(result => result.status !== 'passed')
  ) {
    acceptanceFailures.push(
      'Final verification commands did not all pass.',
    );
  }
  const verification: RepairVerification = {
    ok: acceptanceFailures.length === 0,
    repository,
    startedAt,
    completedAt: new Date().toISOString(),
    acceptanceFailures: Object.freeze(
      acceptanceFailures,
    ),
    results,
    ...(mutationAssurance
      ? { mutationAssurance }
      : {}),
  };
  if (options.reportPath) {
    const reportPath = await outputPathWithinRepository(
      repository,
      options.reportPath,
      'Verification report path',
    );
    await writePrivateFile(
      reportPath,
      `${stableStringify(verification, 2)}\n`,
    );
  }
  return verification;
};
