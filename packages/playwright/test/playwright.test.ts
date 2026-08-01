import {
  access,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import {
  clearRegistry,
  invariant,
  parity,
  runLaw,
  runLaws,
} from '@rulereplay/core';
import {
  browserAuthority,
  currentBrowserExecution,
  materializeBrowserWorld,
  observeVisibleState,
  playwrightTier,
  resolveBrowserUrl,
  withBrowserWorld,
} from '@rulereplay/playwright';
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  PageScreenshotOptions,
} from 'playwright';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

interface FakeBrowser {
  browser: Browser;
  pages: Array<{
    id: number;
    url: string;
    closed: boolean;
  }>;
  contextCloses: number;
  traceStarts: number;
  traceStops: number;
  screenshotOptions: PageScreenshotOptions[];
}

const makeBrowser = (): FakeBrowser => {
  const state: FakeBrowser = {
    browser: undefined as unknown as Browser,
    pages: [],
    contextCloses: 0,
    traceStarts: 0,
    traceStops: 0,
    screenshotOptions: [],
  };
  const browser = {
    version: () => 'fake-1.0',
    close: vi.fn(async () => undefined),
    async newContext() {
      const context = {
        tracing: {
          async start() {
            state.traceStarts += 1;
          },
          async stop(options?: { path?: string }) {
            state.traceStops += 1;
            if (options?.path) {
              const { writeFile } = await import(
                'node:fs/promises'
              );
              await writeFile(options.path, 'trace');
            }
          },
        },
        async newPage() {
          const pageState = {
            id: state.pages.length + 1,
            url: 'about:blank',
            closed: false,
          };
          state.pages.push(pageState);
          const page = {
            on: vi.fn(),
            setDefaultTimeout: vi.fn(),
            setDefaultNavigationTimeout: vi.fn(),
            async goto(url: string) {
              pageState.url = url;
              return null;
            },
            url() {
              return pageState.url;
            },
            async screenshot(options: PageScreenshotOptions) {
              state.screenshotOptions.push(options);
              return Buffer.from(`page-${pageState.id}`);
            },
            async close() {
              pageState.closed = true;
            },
          } as unknown as Page;
          return page;
        },
        async close() {
          state.contextCloses += 1;
        },
      } as unknown as BrowserContext;
      return context;
    },
  } as unknown as Browser;
  state.browser = browser;
  return state;
};

beforeEach(() => {
  clearRegistry();
});

describe('browser authority and tier lifecycle', () => {
  it('resolves relative starts, gives every authority its own page, and closes the context', async () => {
    const fake = makeBrowser();
    const first = browserAuthority({
      name: 'supplier-portal',
      start: (world: { path: string }) => world.path,
      observe: ({ page }) => ({
        url: page.url(),
      }),
    });
    const second = browserAuthority({
      name: 'buyer-portal',
      start: '/buyer',
      observe: ({ page }) => ({
        url: page.url(),
      }),
    });
    const law = parity({
      id: 'browser.authorities-own-isolated-pages',
      given: { path: '/supplier/token' },
      authorities: {
        supplier: first,
        buyer: second,
      },
      must: ({ observations }) => {
        expect(observations).toEqual({
          supplier: {
            url: 'http://localhost:3000/supplier/token',
          },
          buyer: {
            url: 'http://localhost:3000/buyer',
          },
        });
      },
    });
    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        baseURL: 'http://localhost:3000',
        screenshot: false,
        trace: false,
      }),
      runs: 1,
      seed: 2,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('passed');
    expect(fake.pages).toHaveLength(2);
    expect(fake.pages.every(page => page.closed)).toBe(true);
    expect(fake.contextCloses).toBe(1);
  });

  it('refuses authoritative browser proof when no browser authority executes', async () => {
    const fake = makeBrowser();
    const law = invariant({
      id: 'browser.requires-real-adapter-boundary',
      given: 2,
      run: value => value * 2,
      must: ({ result }) => {
        expect(result).toBe(4);
      },
    });

    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        screenshot: false,
        trace: false,
      }),
      runs: 1,
      seed: 4,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'did not execute a browser authority',
    );
    expect(fake.contextCloses).toBe(1);
  });

  it('buffers screenshots and writes them only when the law fails', async () => {
    const fake = makeBrowser();
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-browser-'),
    );
    const portal = browserAuthority({
      name: 'supplier portal',
      start: '/supplier',
      observe: ({ page }) => page.url(),
    });
    const law = invariant({
      id: 'browser.failure-keeps-artifacts',
      given: true,
      run: (world, context) => portal.run(
        { path: world },
        context,
      ),
      must: () => {
        throw new Error('visible contradiction');
      },
    });
    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        baseURL: 'http://localhost:3000',
        artifactsDirectory: directory,
        screenshot: 'on-failure',
        trace: false,
      }),
      runs: 1,
      seed: 9,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('failed');
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/supplier-portal\.png$/);
    expect(
      await readFile(join(directory, files[0]!), 'utf8'),
    ).toBe('page-1');
  });

  it('keeps redacted browser logs with a failure trace even when screenshots are disabled', async () => {
    const fake = makeBrowser();
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-browser-logs-'),
    );
    const portal = browserAuthority({
      name: 'supplier-portal',
      start: '/supplier?token=private-query-token',
      screenshot: false,
      observe(): string {
        currentBrowserExecution().logs.push({
          type: 'console',
          authority: 'supplier-portal',
          message:
            'Authorization: Bearer private-bearer-token',
          at: new Date(0).toISOString(),
        });
        throw new Error('visible contradiction');
      },
    });
    const law = invariant({
      id: 'browser.failure-keeps-redacted-logs',
      given: true,
      run: (world, context) => portal.run(world, context),
      must: () => undefined,
    });
    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        baseURL: 'http://localhost:3000',
        artifactsDirectory: directory,
        screenshot: false,
        trace: 'on-failure',
      }),
      runs: 1,
      seed: 10,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    const files = await readdir(directory);
    expect(files.some(file => file.endsWith('trace.zip'))).toBe(
      true,
    );
    const log = files.find(file =>
      file.endsWith('browser-log.json'),
    );
    expect(log).toBeDefined();
    const body = await readFile(join(directory, log!), 'utf8');
    expect(body).toContain('[REDACTED]');
    expect(body).not.toContain('private-bearer-token');
  });

  it('forces buffered PNG screenshots and ignores direct output paths', async () => {
    const fake = makeBrowser();
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-browser-png-'),
    );
    const escapedPath = join(directory, 'escaped.jpeg');
    const portal = browserAuthority({
      name: 'supplier-portal',
      start: '/supplier',
      screenshot: {
        type: 'jpeg',
        path: escapedPath,
        fullPage: false,
      } as never,
      observe: ({ page }) => page.url(),
    });
    const law = invariant({
      id: 'browser.screenshots-remain-buffered-png',
      given: true,
      run: (world, context) => portal.run(world, context),
      must: () => undefined,
    });
    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        baseURL: 'http://localhost:3000',
        artifactsDirectory: directory,
        screenshot: 'always',
        trace: false,
      }),
      runs: 1,
      seed: 11,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('passed');
    expect(fake.screenshotOptions).toEqual([
      expect.objectContaining({
        type: 'png',
        fullPage: false,
      }),
    ]);
    expect(fake.screenshotOptions[0]).not.toHaveProperty('path');
    await expect(access(escapedPath)).rejects.toThrow();
  });

  it('still stops tracing and closes the browser context when artifact writing fails', async () => {
    const fake = makeBrowser();
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-browser-cleanup-'),
    );
    const blockedDirectory = join(directory, 'not-a-directory');
    await writeFile(blockedDirectory, 'file');
    const portal = browserAuthority({
      name: 'supplier-portal',
      start: '/supplier',
      observe: ({ page }) => page.url(),
    });
    const law = invariant({
      id: 'browser.cleanup-survives-artifact-errors',
      given: true,
      run: (world, context) => portal.run(world, context),
      must: () => undefined,
    });
    const result = await runLaw(law, {
      tier: playwrightTier({
        browser: fake.browser,
        baseURL: 'http://localhost:3000',
        artifactsDirectory: blockedDirectory,
        screenshot: 'always',
        trace: 'always',
      }),
      runs: 1,
      seed: 12,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(fake.traceStops).toBe(1);
    expect(fake.contextCloses).toBe(1);
  });

  it('keeps failure metadata isolated across concurrent laws sharing one tier', async () => {
    const fake = makeBrowser();
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-browser-metadata-'),
    );
    const tier = playwrightTier({
      browser: fake.browser,
      artifactsDirectory: directory,
      screenshot: false,
      trace: 'on-failure',
    });
    const portal = browserAuthority({
      name: 'metadata-page',
      screenshot: false,
      observe: ({ page }) => page.url(),
    });
    const laws = [
      'browser.concurrent-metadata-one',
      'browser.concurrent-metadata-two',
    ].map(id =>
      invariant({
        id,
        given: true,
        run: (value, context) =>
          portal.run(value, context),
        must: () => {
          throw new Error(`failure for ${id}`);
        },
      }),
    );
    const results = await runLaws(laws, {
      tier,
      runs: 1,
      seed: 13,
      concurrency: 2,
      cache: false,
      receipts: false,
    });

    expect(results).toHaveLength(2);
    for (const result of results) {
      const artifacts = result.finding?.receipt.environment
        .browserArtifacts as Array<{ path: string }>;
      expect(artifacts).toHaveLength(1);
      expect(artifacts[0]?.path).toContain(result.law.id);
    }
  });

  it('fails closed on a relative URL without a base', () => {
    expect(() => resolveBrowserUrl('/supplier')).toThrow(
      /requires baseURL/,
    );
  });
});

describe('visible-state observations', () => {
  it('reads and canonicalises semantic values from locators', async () => {
    const locator = {
      innerText: async () => '  Upload   evidence  ',
      allInnerTexts: async () => [' Beta ', 'Alpha'],
      inputValue: async () => ' value ',
      getAttribute: async (name: string) =>
        name === 'data-status' ? 'RED' : null,
      isVisible: async () => true,
      count: async () => 2,
      isChecked: async () => false,
    } as unknown as Locator;
    const page = {
      locator: () => locator,
      getByTestId: () => locator,
    } as unknown as Page;
    const observed = await observeVisibleState(page, {
      nextAction: '[data-next-action]',
      missing: {
        testId: 'missing-requirement',
        kind: 'texts',
        sort: true,
      },
      status: {
        locator,
        kind: 'attribute',
        attribute: 'data-status',
      },
      visible: {
        selector: '#panel',
        kind: 'visible',
      },
    });
    expect(observed).toEqual({
      nextAction: 'Upload evidence',
      missing: ['Alpha', 'Beta'],
      status: 'RED',
      visible: true,
    });
  });
});

describe('generated-world browser fixtures', () => {
  it('materialises deterministic generated worlds and owns fixture cleanup', async () => {
    const arbitrary = fc.record({
      supplier: fc.integer({ min: 1, max: 1_000 }),
    });
    const left = await materializeBrowserWorld(arbitrary, 42);
    const right = await materializeBrowserWorld(arbitrary, 42);
    expect(left).toEqual(right);

    const fake = makeBrowser();
    const result = await withBrowserWorld({
      browser: fake.browser,
      given: arbitrary,
      seed: 42,
      run: ({ world, page }) => ({
        world,
        initialUrl: page.url(),
      }),
    });
    expect(result.world).toEqual(left);
    expect(result.initialUrl).toBe('about:blank');
    expect(fake.contextCloses).toBe(1);
  });
});
