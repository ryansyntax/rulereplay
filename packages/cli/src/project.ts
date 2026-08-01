import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  clearRegistry,
  defaultConfig,
  defineConfig,
  getRegisteredLaws,
  registerLaw,
} from '@rulereplay/core';
import type {
  AnyLaw,
  RuleReplayConfig,
  RuleReplayConfigInput,
  PromotionPlan,
  Tier,
  UnknownRecord,
} from '@rulereplay/core';
import fg from 'fast-glob';
import { createJiti } from 'jiti';

export interface RuleReplayProject {
  cwd: string;
  config: RuleReplayConfig;
  tiers: Readonly<Record<string, Tier | (() => Tier)>>;
  laws: AnyLaw[];
  configPath?: string;
  lawFiles: string[];
  promotionPlan?: ConfiguredPromotionPlan;
  environment?: UnknownRecord;
  close?: () => Promise<void>;
}

export type ConfiguredPromotionPlan =
  | PromotionPlan
  | (() => PromotionPlan);

export interface RuleReplayPhpProjectDefinition {
  readonly project?: string;
  readonly phpBinary?: string;
  readonly workerPath?: string;
  readonly workers?: number;
  readonly startupTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxMessageBytes?: number;
  readonly env?: NodeJS.ProcessEnv;
}

export type RuleReplayProjectDefinition =
  RuleReplayConfigInput & {
    tiers?: Readonly<
      Record<string, Tier | (() => Tier)>
    >;
    promotionPlan?: ConfiguredPromotionPlan;
    /**
     * `rulereplay.php` is discovered automatically. Set this to `false` to
     * disable discovery, `true` to require the default file, or provide
     * worker options and an alternate project path.
     */
    php?: boolean | RuleReplayPhpProjectDefinition;
  };

const CONFIG_NAMES = [
  'rulereplay.config.ts',
  'rulereplay.config.mts',
  'rulereplay.config.js',
  'rulereplay.config.mjs',
  'rulereplay.config.cjs',
] as const;

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

export const findConfig = async (
  cwd: string,
  explicit?: string,
): Promise<string | undefined> => {
  if (explicit) {
    const path = resolve(cwd, explicit);
    if (!(await exists(path))) {
      throw new Error(`RuleReplay config not found: ${path}`);
    }
    return path;
  }
  for (const name of CONFIG_NAMES) {
    const path = join(cwd, name);
    if (await exists(path)) return path;
  }
  return undefined;
};

const collectExportedLaws = (
  value: unknown,
  output: AnyLaw[],
  seen = new WeakSet<object>(),
): void => {
  if (!value || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (
    '__ruleReplayLaw' in value &&
    (value as { __ruleReplayLaw?: unknown }).__ruleReplayLaw === true
  ) {
    output.push(value as AnyLaw);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExportedLaws(item, output, seen);
    return;
  }
  for (const item of Object.values(value)) {
    collectExportedLaws(item, output, seen);
  }
};

export const loadProject = async (
  options: {
    cwd?: string;
    configPath?: string;
  } = {},
): Promise<RuleReplayProject> => {
  const cwd = resolve(options.cwd ?? process.cwd());
  clearRegistry();
  const configPath = await findConfig(cwd, options.configPath);
  const jiti = createJiti(pathToFileURL(join(cwd, 'rulereplay-loader.js')).href, {
    interopDefault: true,
    moduleCache: true,
  });

  let input: RuleReplayProjectDefinition = {};
  if (configPath) {
    const imported = await jiti.import(configPath, {
      default: true,
    });
    input = (imported ?? {}) as typeof input;
  }
  const {
    tiers = {},
    promotionPlan,
    php,
    ...configInput
  } = input;
  const config = defineConfig(configInput);
  const patterns = config.laws;
  const lawFiles = await fg([...patterns], {
    cwd,
    absolute: true,
    onlyFiles: true,
    unique: true,
    ignore: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.rulereplay/**',
      '**/coverage/**',
    ],
  });
  const exported: AnyLaw[] = [];
  for (const file of lawFiles.sort()) {
    const module = await jiti.import(file);
    collectExportedLaws(module, exported);
  }
  for (const law of exported) registerLaw(law);

  const defaultPhpProject = join(cwd, 'rulereplay.php');
  const phpDefinition =
    php === false
      ? undefined
      : php === true
        ? {}
        : php ??
          ((await exists(defaultPhpProject))
            ? {}
            : undefined);
  const closeCallbacks: Array<() => Promise<void>> = [];
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    const results = await Promise.allSettled(
      [...closeCallbacks]
        .reverse()
        .map(callback => callback()),
    );
    const failures = results.flatMap(result =>
      result.status === 'rejected' ? [result.reason] : [],
    );
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        'Unable to close the RuleReplay project cleanly.',
      );
    }
  };

  try {
    let environment: UnknownRecord | undefined;
    if (phpDefinition) {
      let integration: typeof import('@rulereplay/php');
      try {
        integration = await import('@rulereplay/php');
      } catch (error) {
        throw new Error(
          'A RuleReplay PHP project was configured or discovered, but @rulereplay/php could not be loaded. Install @rulereplay/cli with optional dependencies enabled.',
          { cause: error },
        );
      }
      const {
        project = 'rulereplay.php',
        ...workerOptions
      } = phpDefinition;
      const phpProject = await integration.loadPhpProject({
        ...workerOptions,
        cwd,
        project,
      });
      closeCallbacks.push(() => phpProject.close());
      environment = phpProject.environment;
      lawFiles.push(resolve(cwd, project));
    }

    return {
      cwd,
      config: {
        ...defaultConfig,
        ...config,
        receiptsDirectory: resolve(
          cwd,
          config.receiptsDirectory,
        ),
        cacheDirectory: resolve(cwd, config.cacheDirectory),
      },
      tiers,
      laws: getRegisteredLaws(),
      ...(configPath ? { configPath } : {}),
      ...(promotionPlan ? { promotionPlan } : {}),
      ...(environment ? { environment } : {}),
      lawFiles,
      close,
    };
  } catch (error) {
    try {
      await close();
    } catch (closeError) {
      throw new AggregateError(
        [error, closeError],
        'RuleReplay project loading and cleanup both failed.',
      );
    }
    throw error;
  }
};
