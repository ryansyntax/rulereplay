import { resolve } from 'node:path';
import { RuleReplayConfigurationError } from './errors.js';
import type { TierName } from './types.js';
import { RULEREPLAY_VERSION } from './version.js';

export interface RuleReplayConfig {
  readonly receiptsDirectory: string;
  readonly cacheDirectory: string;
  readonly failClosed: boolean;
  readonly runs: Readonly<Record<string, number>>;
  readonly performance: {
    readonly pureWorkers: number | 'auto';
    readonly postgresWorkers: number;
    readonly browserWorkers: number;
    readonly cache: boolean;
  };
  readonly postgres: {
    readonly disposable: boolean;
    readonly requireAllMigrations: boolean;
    readonly useTemplateDatabase: boolean;
  };
  readonly redact: readonly string[];
  readonly laws: readonly string[];
  readonly criticalTags: readonly string[];
  /**
   * Product capabilities that must be named by at least one law's `covers`
   * mapping for fail-closed project verification to pass.
   */
  readonly criticalCoverage: readonly string[];
  readonly packageVersion: string;
  readonly schemaHash?: string;
  readonly migrationHash?: string;
  readonly tiers?: Readonly<Record<string, unknown>>;
}

export type RuleReplayConfigInput = Partial<
  Omit<
    RuleReplayConfig,
    'performance' | 'postgres' | 'runs'
  >
> & {
  performance?: Partial<RuleReplayConfig['performance']>;
  postgres?: Partial<RuleReplayConfig['postgres']>;
  runs?: Partial<Record<TierName, number>>;
};

const freezeConfig = (
  config: RuleReplayConfig,
): RuleReplayConfig =>
  Object.freeze({
    ...config,
    runs: Object.freeze({ ...config.runs }),
    performance: Object.freeze({ ...config.performance }),
    postgres: Object.freeze({ ...config.postgres }),
    redact: Object.freeze([...config.redact]),
    laws: Object.freeze([...config.laws]),
    criticalTags: Object.freeze([...config.criticalTags]),
    criticalCoverage: Object.freeze([
      ...config.criticalCoverage,
    ]),
    ...(config.tiers
      ? { tiers: Object.freeze({ ...config.tiers }) }
      : {}),
  });

const configError = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid RuleReplay configuration: ${message}`,
  );
};

const validatePositiveInteger = (
  value: number,
  path: string,
): void => {
  if (!Number.isInteger(value) || value < 1) {
    configError(`${path} must be a positive integer.`);
  }
};

const validateConfig = (
  config: RuleReplayConfig,
): RuleReplayConfig => {
  if (!config.receiptsDirectory.trim()) {
    configError('receiptsDirectory must not be empty.');
  }
  if (!config.cacheDirectory.trim()) {
    configError('cacheDirectory must not be empty.');
  }
  for (const [tier, runs] of Object.entries(config.runs)) {
    validatePositiveInteger(runs, `runs.${tier}`);
  }
  if (config.performance.pureWorkers !== 'auto') {
    validatePositiveInteger(
      config.performance.pureWorkers,
      'performance.pureWorkers',
    );
  }
  validatePositiveInteger(
    config.performance.postgresWorkers,
    'performance.postgresWorkers',
  );
  validatePositiveInteger(
    config.performance.browserWorkers,
    'performance.browserWorkers',
  );
  for (const [path, values] of [
    ['redact', config.redact],
    ['laws', config.laws],
    ['criticalTags', config.criticalTags],
    ['criticalCoverage', config.criticalCoverage],
  ] as const) {
    if (
      values.some(
        value => !value.trim() || value.trim() !== value,
      )
    ) {
      configError(`${path} contains an empty or padded value.`);
    }
    if (new Set(values).size !== values.length) {
      configError(`${path} contains duplicate values.`);
    }
  }
  if (!config.packageVersion.trim()) {
    configError('packageVersion must not be empty.');
  }
  return config;
};

export const defaultConfig: RuleReplayConfig = freezeConfig({
  receiptsDirectory: '.rulereplay/findings',
  cacheDirectory: '.rulereplay/cache',
  failClosed: true,
  runs: {
    pure: 1_000,
    model: 100,
    postgres: 40,
    route: 20,
    worker: 20,
    browser: 5,
  },
  performance: {
    pureWorkers: 'auto',
    postgresWorkers: 4,
    browserWorkers: 2,
    cache: true,
  },
  postgres: {
    disposable: true,
    requireAllMigrations: true,
    useTemplateDatabase: true,
  },
  redact: [
    '**.password',
    '**.passwordHash',
    '**.token',
    '**.tokens.*',
    '**.secret',
    '**.authorization',
    '**.cookie',
    '**.emailBody',
    '**.privateDocument',
    '**.providerCredentials',
  ],
  laws: [
    '**/*.law.{ts,tsx,js,mjs,cjs}',
    '**/*.rulereplay.{ts,tsx,js,mjs,cjs}',
  ],
  criticalTags: ['critical'],
  criticalCoverage: [],
  packageVersion: RULEREPLAY_VERSION,
} satisfies RuleReplayConfig);

export const defineConfig = (
  input: RuleReplayConfigInput,
): RuleReplayConfig =>
  freezeConfig(
    validateConfig({
      ...defaultConfig,
      ...input,
      receiptsDirectory:
        input.receiptsDirectory ??
        defaultConfig.receiptsDirectory,
      cacheDirectory:
        input.cacheDirectory ?? defaultConfig.cacheDirectory,
      runs: {
        ...defaultConfig.runs,
        ...input.runs,
      },
      performance: {
        ...defaultConfig.performance,
        ...input.performance,
      },
      postgres: {
        ...defaultConfig.postgres,
        ...input.postgres,
      },
      redact: [...(input.redact ?? defaultConfig.redact)],
      laws: [...(input.laws ?? defaultConfig.laws)],
      criticalTags: [
        ...(input.criticalTags ?? defaultConfig.criticalTags),
      ],
      criticalCoverage: [
        ...(input.criticalCoverage ??
          defaultConfig.criticalCoverage),
      ],
    }),
  );

export const resolveConfigPaths = (
  config: RuleReplayConfig,
  cwd = process.cwd(),
): RuleReplayConfig =>
  freezeConfig({
    ...config,
    receiptsDirectory: resolve(cwd, config.receiptsDirectory),
    cacheDirectory: resolve(cwd, config.cacheDirectory),
  });
