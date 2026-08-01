import {
  RuleReplayConfigurationError,
  authority,
} from '@rulereplay/core';
import type {
  Authority,
  Awaitable,
  RunContext,
} from '@rulereplay/core';
import type {
  Page,
} from 'playwright';
import {
  queueBrowserArtifact,
} from './artifacts.js';
import {
  currentBrowserExecution,
} from './tier.js';
import type {
  BrowserAuthorityContext,
  BrowserExecution,
  BufferedScreenshotOptions,
} from './types.js';

export const resolveBrowserUrl = (
  value: string | URL,
  baseURL?: string,
): string => {
  if (value instanceof URL) return value.toString();
  try {
    return new URL(value).toString();
  } catch {
    if (!baseURL) {
      throw new RuleReplayConfigurationError(
        `Relative browser URL "${value}" requires baseURL on browserAuthority or playwrightTier.`,
      );
    }
    return new URL(value, baseURL).toString();
  }
};

const listenForDiagnostics = (
  page: Page,
  execution: BrowserExecution,
  authorityName: string,
): void => {
  page.on('console', message => {
    execution.logs.push({
      type: 'console',
      authority: authorityName,
      message: `[${message.type()}] ${message.text()}`,
      at: new Date().toISOString(),
    });
  });
  page.on('pageerror', error => {
    execution.logs.push({
      type: 'pageerror',
      authority: authorityName,
      message: error.message,
      at: new Date().toISOString(),
    });
  });
  page.on('requestfailed', request => {
    execution.logs.push({
      type: 'requestfailed',
      authority: authorityName,
      message: `${request.method()} ${request.url()}: ${
        request.failure()?.errorText ?? 'request failed'
      }`,
      at: new Date().toISOString(),
    });
  });
};

export const capturePageScreenshot = async (
  page: Page,
  options: {
    name: string;
    execution?: BrowserExecution;
    screenshot?: BufferedScreenshotOptions;
  },
): Promise<void> => {
  const execution =
    options.execution ?? currentBrowserExecution();
  const configured =
    (options.screenshot ?? {}) as BufferedScreenshotOptions & {
      path?: unknown;
      type?: unknown;
    };
  const {
    path: _ignoredPath,
    type: _ignoredType,
    ...safeOptions
  } = configured;
  const content = await page.screenshot({
    ...safeOptions,
    type: 'png',
    fullPage: safeOptions.fullPage ?? true,
  });
  queueBrowserArtifact(execution, {
    type: 'screenshot',
    name: options.name,
    extension: 'png',
    content,
  });
};

export interface BrowserAuthorityOptions<
  TWorld,
  TObservation,
> {
  name?: string;
  start?:
    | string
    | URL
    | ((
        world: TWorld,
        context: RunContext,
      ) => Awaitable<string | URL>);
  baseURL?: string;
  goto?: NonNullable<Parameters<Page['goto']>[1]>;
  timeout?: number;
  setup?: (
    input: BrowserAuthorityContext<TWorld>,
  ) => Awaitable<void>;
  ready?: (
    input: BrowserAuthorityContext<TWorld>,
  ) => Awaitable<void>;
  observe: (
    input: BrowserAuthorityContext<TWorld>,
  ) => Awaitable<TObservation>;
  screenshot?: false | BufferedScreenshotOptions;
}

export const browserAuthority = <
  TWorld,
  TObservation,
>(
  options: BrowserAuthorityOptions<TWorld, TObservation>,
): Authority<TWorld, TObservation> => {
  const name = options.name ?? 'browser';
  return authority({
    name,
    async run(world, context) {
      const execution = currentBrowserExecution();
      execution.authorityRuns += 1;
      const page = await execution.context.newPage();
      listenForDiagnostics(page, execution, name);
      if (options.timeout !== undefined) {
        page.setDefaultTimeout(options.timeout);
        page.setDefaultNavigationTimeout(options.timeout);
      }
      const input: BrowserAuthorityContext<TWorld> = {
        page,
        browser: execution.browser,
        browserContext: execution.context,
        world,
        context,
      };
      let captured = false;
      const capture = async (): Promise<void> => {
        if (
          captured ||
          options.screenshot === false ||
          execution.screenshot === false
        ) {
          return;
        }
        captured = true;
        await capturePageScreenshot(page, {
          execution,
          name,
          ...(options.screenshot
            ? { screenshot: options.screenshot }
            : {}),
        });
      };
      try {
        await options.setup?.(input);
        if (options.start !== undefined) {
          const start =
            typeof options.start === 'function'
              ? await options.start(world, context)
              : options.start;
          await page.goto(
            resolveBrowserUrl(
              start,
              options.baseURL ?? execution.baseURL,
            ),
            options.goto,
          );
        }
        await options.ready?.(input);
        const observation = await options.observe(input);
        await capture();
        return observation;
      } catch (error) {
        await capture().catch(captureError => {
          execution.logs.push({
            type: 'pageerror',
            authority: name,
            message: `Screenshot capture failed: ${
              captureError instanceof Error
                ? captureError.message
                : String(captureError)
            }`,
            at: new Date().toISOString(),
          });
        });
        throw error;
      } finally {
        await page.close();
      }
    },
  });
};
