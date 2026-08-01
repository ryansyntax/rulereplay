import * as fc from 'fast-check';
import {
  contentHash,
} from '@rulereplay/core';
import type {
  Awaitable,
} from '@rulereplay/core';
import type {
  Arbitrary,
} from 'fast-check';
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
} from 'playwright';

export type BrowserWorldSource<TWorld> =
  | TWorld
  | Arbitrary<TWorld>
  | ((input: { seed: number }) => Awaitable<TWorld>);

const isArbitrary = <TWorld>(
  value: BrowserWorldSource<TWorld>,
): value is Arbitrary<TWorld> =>
  value !== null &&
  typeof value === 'object' &&
  'generate' in value &&
  'canShrinkWithoutContext' in value;

export const browserFixtureSeed = (
  identity: string,
): number =>
  Number.parseInt(contentHash(identity, 8), 16) &
  0x7fffffff;

export const materializeBrowserWorld = async <TWorld>(
  source: BrowserWorldSource<TWorld>,
  seed: number,
): Promise<TWorld> => {
  if (isArbitrary(source)) {
    const [world] = fc.sample(source, {
      seed,
      numRuns: 1,
    });
    if (world === undefined) {
      throw new Error('Generated browser world produced no sample.');
    }
    return structuredClone(world);
  }
  if (typeof source === 'function') {
    return (
      source as (
        input: { seed: number },
      ) => Awaitable<TWorld>
    )({ seed });
  }
  return structuredClone(source);
};

export interface BrowserWorldFixtureValue<TWorld> {
  world: TWorld;
  seed: number;
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export const withBrowserWorld = async <
  TWorld,
  TResult,
>(options: {
  browser: Browser;
  given: BrowserWorldSource<TWorld>;
  seed: number;
  contextOptions?: BrowserContextOptions;
  prepare?: (
    fixture: BrowserWorldFixtureValue<TWorld>,
  ) => Awaitable<void>;
  run: (
    fixture: BrowserWorldFixtureValue<TWorld>,
  ) => Awaitable<TResult>;
}): Promise<TResult> => {
  const world = await materializeBrowserWorld(
    options.given,
    options.seed,
  );
  const context = await options.browser.newContext(
    options.contextOptions,
  );
  const page = await context.newPage();
  const fixture: BrowserWorldFixtureValue<TWorld> = {
    world,
    seed: options.seed,
    browser: options.browser,
    context,
    page,
  };
  try {
    await options.prepare?.(fixture);
    return await options.run(fixture);
  } finally {
    await context.close();
  }
};

export interface PlaywrightFixtureTestInfo {
  title?: string;
  titlePath?: readonly string[] | (() => readonly string[]);
  retry?: number;
  parallelIndex?: number;
}

const fixtureIdentity = (
  info: PlaywrightFixtureTestInfo | undefined,
): string => {
  if (!info) return 'rulereplay-browser-fixture';
  const rawPath =
    typeof info.titlePath === 'function'
      ? info.titlePath()
      : info.titlePath;
  return [
    ...(rawPath ?? (info.title ? [info.title] : [])),
    `retry:${info.retry ?? 0}`,
    `worker:${info.parallelIndex ?? 0}`,
  ].join(' > ');
};

export const createBrowserWorldFixture = <TWorld>(options: {
  given: BrowserWorldSource<TWorld>;
  seed?: number | ((info: PlaywrightFixtureTestInfo) => number);
  contextOptions?: BrowserContextOptions;
  prepare?: (
    fixture: BrowserWorldFixtureValue<TWorld>,
  ) => Awaitable<void>;
}): ((
  fixtures: { browser: Browser },
  use: (
    value: BrowserWorldFixtureValue<TWorld>,
  ) => Promise<void>,
  testInfo?: PlaywrightFixtureTestInfo,
) => Promise<void>) =>
  async ({ browser }, use, testInfo) => {
    const seed =
      typeof options.seed === 'function'
        ? options.seed(testInfo ?? {})
        : options.seed ??
          browserFixtureSeed(fixtureIdentity(testInfo));
    await withBrowserWorld({
      browser,
      given: options.given,
      seed,
      contextOptions: options.contextOptions,
      prepare: options.prepare,
      run: use,
    });
  };
