import { AsyncLocalStorage } from 'node:async_hooks';
import {
  mkdir,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  RuleReplayConfigurationError,
  defineTier,
} from '@rulereplay/core';
import type {
  LawCaseResult,
  RunContext,
  Tier,
} from '@rulereplay/core';
import {
  chromium,
  firefox,
  webkit,
} from 'playwright';
import type {
  Browser,
  BrowserContextOptions,
  BrowserType,
} from 'playwright';
import {
  queueBrowserArtifact,
  redactBrowserLogEntry,
  safeArtifactSegment,
  writePendingArtifacts,
} from './artifacts.js';
import type {
  BrowserArtifact,
  BrowserExecution,
  PlaywrightTierOptions,
} from './types.js';

const storage = new AsyncLocalStorage<BrowserExecution>();

export const currentBrowserExecution = (): BrowserExecution => {
  const execution = storage.getStore();
  if (!execution) {
    throw new RuleReplayConfigurationError(
      'No Playwright tier execution is active. Run this authority with playwrightTier(...).',
    );
  }
  return execution;
};

const browserTypes = {
  chromium,
  firefox,
  webkit,
} satisfies Record<string, BrowserType>;

const tracePath = (
  execution: BrowserExecution,
): string =>
  join(
    resolve(execution.artifactsDirectory),
    [
      safeArtifactSegment(execution.runContext.lawId),
      String(execution.runContext.seed),
      String(execution.runContext.run),
      'trace.zip',
    ].join('-'),
  );

export const playwrightTier = <TWorld = unknown>(
  options: PlaywrightTierOptions<TWorld> = {},
): Tier => {
  const browserName = options.browserName ?? 'chromium';
  const type =
    options.browserType ?? browserTypes[browserName];
  let browserPromise: Promise<Browser> | undefined;
  let activeSetups = 0;
  const metadata = new WeakMap<
    RunContext,
    {
      artifacts: BrowserArtifact[];
      browserVersion: string;
      authorityRuns: number;
    }
  >();

  const acquireBrowser = (): Promise<Browser> => {
    if (options.browser) return Promise.resolve(options.browser);
    browserPromise ??= type.launch(options.launchOptions);
    return browserPromise;
  };

  return defineTier({
    name: options.name ?? 'browser',
    runs: options.runs,
    authoritative: true,
    async setup() {
      activeSetups += 1;
      try {
        await acquireBrowser();
      } catch (error) {
        activeSetups = Math.max(0, activeSetups - 1);
        browserPromise = undefined;
        throw error;
      }
    },
    async teardown() {
      activeSetups = Math.max(0, activeSetups - 1);
      if (
        activeSetups === 0 &&
        !options.browser &&
        browserPromise
      ) {
        const browser = await browserPromise;
        browserPromise = undefined;
        await browser.close();
      }
    },
    async execute(input) {
      const browser = await acquireBrowser();
      const browserVersion = browser.version();
      const configuredContext =
        typeof options.contextOptions === 'function'
          ? await options.contextOptions(
              input.world as TWorld,
              input.context,
            )
          : options.contextOptions ?? {};
      const contextOptions: BrowserContextOptions = {
        ...(options.baseURL &&
        configuredContext.baseURL === undefined
          ? { baseURL: options.baseURL }
          : {}),
        ...configuredContext,
      };
      const browserContext =
        await browser.newContext(contextOptions);
      const execution: BrowserExecution = {
        browser,
        context: browserContext,
        baseURL:
          contextOptions.baseURL ?? options.baseURL,
        runContext: input.context,
        screenshot: options.screenshot ?? 'on-failure',
        artifactsDirectory:
          options.artifactsDirectory ??
          '.rulereplay/browser-artifacts',
        pendingArtifacts: [],
        artifacts: [],
        logs: [],
        authorityRuns: 0,
      };
      const tracePolicy = options.trace ?? 'on-failure';
      let traceStarted = false;
      let failed = false;
      let primaryError: unknown;
      try {
        if (tracePolicy) {
          await browserContext.tracing.start({
            screenshots: true,
            snapshots: true,
            sources: true,
          });
          traceStarted = true;
        }
        await options.prepare?.({
          browser,
          context: browserContext,
          world: input.world as TWorld,
          runContext: input.context,
        });
        const outcome = await storage.run(
          execution,
          async (): Promise<
            | {
                status: 'fulfilled';
                value: LawCaseResult;
              }
            | {
                status: 'rejected';
                reason: unknown;
              }
          > => {
            try {
              return {
                status: 'fulfilled',
                value: await input.execute(),
              };
            } catch (reason) {
              return { status: 'rejected', reason };
            }
          },
        );
        if (execution.authorityRuns === 0) {
          const boundaryError =
            new RuleReplayConfigurationError(
              `Browser tier for law "${input.law.id}" did not execute a browser authority. Use browserAuthority() in this law.`,
            );
          if (outcome.status === 'rejected') {
            throw new AggregateError(
              [outcome.reason, boundaryError],
              `Law "${input.law.id}" failed without exercising its browser boundary.`,
            );
          }
          throw boundaryError;
        }
        if (outcome.status === 'rejected') throw outcome.reason;
        return outcome.value;
      } catch (error) {
        failed = true;
        primaryError = error;
        throw error;
      } finally {
        const keepScreenshots =
          execution.screenshot === 'always' ||
          (failed && execution.screenshot === 'on-failure');
        const keepTrace =
          tracePolicy === 'always' ||
          (failed && tracePolicy === 'on-failure');
        const keepLogs =
          failed || keepScreenshots || keepTrace;
        const retained = execution.pendingArtifacts.filter(
          artifact =>
            artifact.type !== 'screenshot' || keepScreenshots,
        );
        execution.pendingArtifacts.splice(
          0,
          execution.pendingArtifacts.length,
          ...retained,
        );
        if (execution.logs.length > 0 && keepLogs) {
          queueBrowserArtifact(execution, {
            type: 'log',
            name: 'browser-log',
            extension: 'json',
            content: `${JSON.stringify(
              execution.logs.map(redactBrowserLogEntry),
              null,
              2,
            )}\n`,
          });
        }
        const cleanupErrors: Error[] = [];
        const recordCleanupError = (
          label: string,
          error: unknown,
        ): void => {
          const current =
            error instanceof Error
              ? error
              : new Error(String(error));
          cleanupErrors.push(
            new Error(`${label}: ${current.message}`, {
              cause: current,
            }),
          );
        };
        if (execution.pendingArtifacts.length > 0) {
          try {
            await writePendingArtifacts(execution);
          } catch (error) {
            recordCleanupError(
              'Writing browser artifacts failed',
              error,
            );
          }
        }
        if (tracePolicy && traceStarted) {
          try {
            if (keepTrace) {
              const path = tracePath(execution);
              await mkdir(
                resolve(execution.artifactsDirectory),
                {
                  recursive: true,
                  mode: 0o700,
                },
              );
              await browserContext.tracing.stop({ path });
              execution.artifacts.push({
                type: 'trace',
                name: 'trace',
                path,
              });
            } else {
              await browserContext.tracing.stop();
            }
          } catch (error) {
            recordCleanupError(
              'Stopping the browser trace failed',
              error,
            );
            if (keepTrace) {
              try {
                await browserContext.tracing.stop();
              } catch (fallbackError) {
                recordCleanupError(
                  'Discarding the browser trace failed',
                  fallbackError,
                );
              }
            }
          }
        }
        try {
          await browserContext.close();
        } catch (error) {
          recordCleanupError(
            'Closing the browser context failed',
            error,
          );
        }
        metadata.set(input.context, {
          artifacts: [...execution.artifacts],
          browserVersion,
          authorityRuns: execution.authorityRuns,
        });
        if (cleanupErrors.length > 0) {
          if (primaryError instanceof Error) {
            primaryError.stack = [
              primaryError.stack ?? primaryError.message,
              'Suppressed browser cleanup errors:',
              ...cleanupErrors.map(error => `- ${error.message}`),
            ].join('\n');
          } else if (primaryError === undefined) {
            if (cleanupErrors.length === 1) {
              throw cleanupErrors[0];
            }
            throw new AggregateError(
              cleanupErrors,
              'Multiple browser cleanup operations failed.',
            );
          }
        }
      }
    },
    metadata(context) {
      const current = context
        ? metadata.get(context)
        : undefined;
      return {
        adapter: '@rulereplay/playwright',
        browserName,
        ...(current
          ? { browserVersion: current.browserVersion }
          : {}),
        browserArtifacts: current?.artifacts ?? [],
        browserAuthorities: current?.authorityRuns ?? 0,
      };
    },
  });
};

export const browserTier = playwrightTier;
