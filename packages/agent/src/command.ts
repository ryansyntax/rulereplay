import {
  spawn,
} from 'node:child_process';
import {
  resolve,
} from 'node:path';
import {
  performance,
} from 'node:perf_hooks';
import type {
  VerificationCommand,
  VerificationCommandResult,
} from './types.js';

const OUTPUT_LIMIT = 1_000_000;

const appendOutput = (
  current: string,
  chunk: Buffer | string,
): string => {
  const next = `${current}${chunk.toString()}`;
  if (next.length <= OUTPUT_LIMIT) return next;
  return `[output truncated]\n${next.slice(-OUTPUT_LIMIT)}`;
};

/**
 * Executes a verification command without a shell and force-terminates its
 * process group after a bounded grace period.
 */
export const runVerificationCommand = async (
  command: VerificationCommand,
  options: {
    repository: string;
    env?: NodeJS.ProcessEnv;
  },
): Promise<VerificationCommandResult> => {
  const args = [...(command.args ?? [])];
  const label =
    command.label ?? [command.command, ...args].join(' ');
  const start = performance.now();
  const timeoutMs = command.timeoutMs ?? 600_000;
  const killGraceMs = command.killGraceMs ?? 2_000;
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    !Number.isInteger(killGraceMs) ||
    killGraceMs < 1
  ) {
    throw new TypeError(
      'Verification command timeoutMs and killGraceMs must be positive integers.',
    );
  }
  return new Promise(resolveResult => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let forceKill:
      | ReturnType<typeof setTimeout>
      | undefined;
    const child = spawn(command.command, args, {
      cwd: resolve(options.repository),
      env: {
        ...process.env,
        ...options.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: process.platform !== 'win32',
    });
    child.stdout.on('data', chunk => {
      stdout = appendOutput(stdout, chunk);
    });
    child.stderr.on('data', chunk => {
      stderr = appendOutput(stderr, chunk);
    });
    const signal = (
      value: NodeJS.Signals,
    ): void => {
      if (
        process.platform !== 'win32' &&
        child.pid !== undefined
      ) {
        try {
          process.kill(-child.pid, value);
          return;
        } catch {
          // Fall back to signalling the direct child.
        }
      }
      child.kill(value);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      signal('SIGTERM');
      forceKill = setTimeout(() => {
        if (!settled) signal('SIGKILL');
      }, killGraceMs);
      forceKill.unref?.();
    }, timeoutMs);
    timeout.unref?.();

    const finish = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceKill) clearTimeout(forceKill);
      resolveResult({
        command: command.command,
        args,
        label,
        status: timedOut
          ? 'timed-out'
          : exitCode === 0
            ? 'passed'
            : 'failed',
        exitCode,
        signal,
        durationMs: performance.now() - start,
        stdout,
        stderr,
      });
    };
    child.on('error', error => {
      stderr = appendOutput(stderr, error.message);
      finish(null, null);
    });
    child.on('exit', finish);
    child.on('close', finish);
  });
};
