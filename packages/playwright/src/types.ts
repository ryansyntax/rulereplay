import type {
  Awaitable,
  RunContext,
} from '@rulereplay/core';
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  BrowserType,
  LaunchOptions,
  Page,
  PageScreenshotOptions,
} from 'playwright';

export type BrowserName = 'chromium' | 'firefox' | 'webkit';
export type ArtifactPolicy = false | 'on-failure' | 'always';
export type BufferedScreenshotOptions = Omit<
  PageScreenshotOptions,
  'path' | 'type'
>;

export interface BrowserArtifact {
  type: 'screenshot' | 'trace' | 'log';
  name: string;
  path: string;
  mediaType?: string;
  sha256?: string;
}

export interface BrowserLogEntry {
  type: 'console' | 'pageerror' | 'requestfailed';
  authority: string;
  message: string;
  at: string;
}

export interface PendingBrowserArtifact {
  type: BrowserArtifact['type'];
  name: string;
  extension: string;
  content: Uint8Array | string;
}

export interface BrowserExecution {
  browser: Browser;
  context: BrowserContext;
  baseURL?: string;
  runContext: RunContext;
  screenshot: ArtifactPolicy;
  artifactsDirectory: string;
  pendingArtifacts: PendingBrowserArtifact[];
  artifacts: BrowserArtifact[];
  logs: BrowserLogEntry[];
  authorityRuns: number;
}

export interface PlaywrightTierOptions<TWorld = unknown> {
  name?: string;
  runs?: number;
  browserName?: BrowserName;
  browser?: Browser;
  browserType?: BrowserType;
  launchOptions?: LaunchOptions;
  contextOptions?:
    | BrowserContextOptions
    | ((
        world: TWorld,
        context: RunContext,
      ) => Awaitable<BrowserContextOptions>);
  baseURL?: string;
  artifactsDirectory?: string;
  screenshot?: ArtifactPolicy;
  trace?: ArtifactPolicy;
  prepare?: (input: {
    browser: Browser;
    context: BrowserContext;
    world: TWorld;
    runContext: RunContext;
  }) => Awaitable<void>;
}

export interface BrowserAuthorityContext<TWorld> {
  page: Page;
  browser: Browser;
  browserContext: BrowserContext;
  world: TWorld;
  context: RunContext;
}
