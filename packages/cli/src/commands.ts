import { availableParallelism } from 'node:os';
import { writeFile } from 'node:fs/promises';
import {
  dirname,
  join,
  resolve,
} from 'node:path';
import {
  RULEREPLAY_VERSION,
  ReceiptStore,
  model,
  pure,
  replayLaw,
  runLaws,
  runPromotionPlan,
  writeReplayResult,
  writeReplaySuccess,
} from '@rulereplay/core';
import type {
  AnyLaw,
  PromotionPlan,
  Tier,
} from '@rulereplay/core';
import {
  booleanOption,
  numberOption,
  stringOption,
} from './args.js';
import type { ParsedArguments } from './args.js';
import {
  createRunReport,
  formatLawInspection,
  formatLawList,
  formatRunSummary,
  generateLawDocumentation,
} from './format.js';
import type { RuleReplayProject } from './project.js';
import {
  verifyFindingReplays,
} from './replay-verification.js';
import { verifyProject } from './verify.js';
import {
  createFindingViewer,
  createProjectViewer,
  loadFindingViewModel,
  loadProjectViewModel,
  openDefaultBrowser,
  waitForViewerShutdown,
  writeFindingReport,
  writeProjectReport,
} from './viewer.js';

export interface CliIo {
  stdout(message: string): void;
  stderr(message: string): void;
}

export const consoleIo: CliIo = {
  stdout: message => process.stdout.write(`${message}\n`),
  stderr: message => process.stderr.write(`${message}\n`),
};

const configuredTier = (
  project: RuleReplayProject,
  name: string,
  runs?: number,
): Tier => {
  const configured = project.tiers[name];
  if (configured) {
    const tier =
      typeof configured === 'function'
        ? configured()
        : configured;
    if (
      !tier ||
      typeof tier !== 'object' ||
      tier.__ruleReplayTier !== true
    ) {
      throw new Error(
        `Configured tier "${name}" did not return a RuleReplay tier.`,
      );
    }
    return tier;
  }
  if (name === 'pure') return pure({ runs });
  if (name === 'model') return model({ runs });
  throw new Error(
    `Tier "${name}" requires an explicit adapter in rulereplay.config.ts. RuleReplay refuses to relabel a pure run as ${name}.`,
  );
};

const configuredPromotionPlan = (
  project: RuleReplayProject,
): PromotionPlan | undefined => {
  const configured = project.promotionPlan;
  if (!configured) return undefined;
  const plan =
    typeof configured === 'function'
      ? configured()
      : configured;
  if (
    !plan ||
    plan.__ruleReplayPromotionPlan !== true ||
    plan.version !== 1
  ) {
    throw new Error(
      'Configured promotionPlan did not return a RuleReplay promotion plan.',
    );
  }
  return plan;
};

const COMMAND_OPTIONS: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  run: new Set([
    'config',
    'tier',
    'tag',
    'runs',
    'seed',
    'path',
    'json',
    'noCache',
    'githubAnnotations',
  ]),
  list: new Set(['config', 'json', 'tag']),
  inspect: new Set(['config']),
  replay: new Set([
    'config',
    'open',
    'noBrowser',
    'port',
    'editor',
  ]),
  open: new Set([
    'config',
    'noBrowser',
    'port',
    'editor',
  ]),
  report: new Set(['config', 'output']),
  docs: new Set(['config', 'output']),
  verify: new Set(['config']),
  investigate: new Set(['config', 'agent']),
  clean: new Set([
    'config',
    'databaseUrl',
    'prefix',
    'olderThanMs',
  ]),
  help: new Set(),
  '--help': new Set(),
  '-h': new Set(),
  version: new Set(),
  '--version': new Set(),
  '-v': new Set(),
};

const validateCommandOptions = (
  args: ParsedArguments,
): void => {
  const allowed = COMMAND_OPTIONS[args.command];
  if (!allowed) return;
  const unknown = Object.keys(args.options).filter(
    option => !allowed.has(option),
  );
  if (unknown.length > 0) {
    throw new Error(
      `Unknown option${
        unknown.length === 1 ? '' : 's'
      } for rulereplay ${args.command}: ${unknown
        .map(option =>
          `--${option.replace(
            /[A-Z]/g,
            character => `-${character.toLowerCase()}`,
          )}`,
        )
        .join(', ')}`,
    );
  }
};

const requireLaw = (
  laws: readonly AnyLaw[],
  id: string,
): AnyLaw => {
  const law = laws.find(candidate => candidate.id === id);
  if (!law) {
    throw new Error(
      `Unknown RuleReplay law "${id}". Run "rulereplay list" to see discovered laws.`,
    );
  }
  return law;
};

const githubCommandValue = (
  value: string,
  property = false,
): string => {
  const escaped = value
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  return property
    ? escaped
        .replaceAll(':', '%3A')
        .replaceAll(',', '%2C')
    : escaped;
};

export const formatGitHubAnnotations = (
  results: Awaited<ReturnType<typeof runLaws>>,
): readonly string[] =>
  results.flatMap(result => {
    if (result.status !== 'failed' || !result.finding) {
      return [];
    }
    const receipt = result.finding.receipt;
    const source =
      receipt.evidence.sourceLocations.find(
        location => location.eventId === 'verdict',
      ) ?? receipt.evidence.sourceLocations[0];
    const properties = [
      source
        ? `file=${githubCommandValue(
            source.file,
            true,
          )}`
        : undefined,
      source?.line === undefined
        ? undefined
        : `line=${String(source.line)}`,
      source?.column === undefined
        ? undefined
        : `col=${String(source.column)}`,
      `title=${githubCommandValue(
        `RuleReplay · ${receipt.lawId}`,
        true,
      )}`,
    ].filter(
      (value): value is string => value !== undefined,
    );
    return [
      `::error ${properties.join(',')}::${githubCommandValue(
        `${receipt.error.message} Finding ${receipt.id}. Replay: npx rulereplay replay ${receipt.id}`,
      )}`,
    ];
  });

const runCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const id = args.positionals[0];
  const tag = stringOption(args.options, 'tag');
  const requestedTier = stringOption(
    args.options,
    'tier',
  );
  const runs = numberOption(args.options, 'runs');
  const seed = numberOption(args.options, 'seed');
  const path = stringOption(args.options, 'path');
  if (path && !id) {
    throw new Error(
      'rulereplay run --path requires one law id.',
    );
  }
  const plan =
    requestedTier === undefined
      ? configuredPromotionPlan(project)
      : undefined;
  const startedAt = performance.now();
  const common = {
    ...(id ? { id } : {}),
    ...(tag ? { tag } : {}),
    ...(runs === undefined ? {} : { runs }),
    ...(seed === undefined ? {} : { seed }),
    ...(path === undefined ? {} : { path }),
    ...(booleanOption(args.options, 'noCache')
      ? { cache: false as const }
      : {}),
    ...(project.environment
      ? { environment: project.environment }
      : {}),
    config: project.config,
  };
  const results = plan
    ? await runPromotionPlan(project.laws, {
        ...common,
        plan,
      })
    : await (async () => {
        const tier = configuredTier(
          project,
          requestedTier ?? 'pure',
          runs,
        );
        const pureWorkers =
          project.config.performance.pureWorkers ===
          'auto'
            ? availableParallelism()
            : project.config.performance.pureWorkers;
        const concurrency =
          tier.name === 'pure'
            ? pureWorkers
            : tier.name === 'postgres'
              ? project.config.performance
                  .postgresWorkers
              : tier.name === 'browser'
                ? project.config.performance
                    .browserWorkers
                : 1;
        return runLaws(project.laws, {
          ...common,
          tier,
          concurrency,
        });
      })();
  const durationMs = performance.now() - startedAt;
  if (id && results.length === 0) requireLaw(project.laws, id);
  if (
    booleanOption(args.options, 'githubAnnotations') ||
    process.env.GITHUB_ACTIONS === 'true'
  ) {
    for (const annotation of formatGitHubAnnotations(
      results,
    )) {
      io.stdout(annotation);
    }
  }
  if (booleanOption(args.options, 'json')) {
    io.stdout(
      JSON.stringify(
        createRunReport(results, {
          durationMs,
          ...(plan ? { plan: plan.name } : {}),
        }),
        null,
        2,
      ),
    );
  } else {
    io.stdout(
      formatRunSummary(results, {
        durationMs,
        ...(plan ? { plan: plan.name } : {}),
      }),
    );
  }
  return results.some(result => result.status === 'failed') ? 1 : 0;
};

const replayCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const id = args.positionals[0];
  if (!id) {
    throw new Error(
      'Usage: rulereplay replay RULEREPLAY-0001',
    );
  }
  const store = new ReceiptStore({
    directory: project.config.receiptsDirectory,
    redact: project.config.redact,
  });
  const receiptTarget = id.endsWith('.json')
    ? resolve(project.cwd, id)
    : id;
  const receipt = await store.read(receiptTarget);
  const law = requireLaw(project.laws, receipt.lawId);
  const tier = configuredTier(project, receipt.tier, 1);
  const result = await replayLaw(law, receipt, {
    tier,
    config: project.config,
    cache: false,
    receipts: false,
    ...(project.environment
      ? { environment: project.environment }
      : {}),
  });
  io.stdout(formatRunSummary([result]));
  const findingDirectory = id.endsWith('.json')
    ? dirname(receiptTarget)
    : join(store.directory, receipt.id);
  const replayResult = await writeReplayResult({
    findingDirectory,
    receipt,
    result,
    ruleReplayVersion: project.config.packageVersion,
    redact: project.config.redact,
  });
  io.stdout(
    `Replay evidence recorded: ${replayResult.path}`,
  );
  if (result.status === 'passed') {
    await writeReplaySuccess({
      findingDirectory,
      receipt,
      ruleReplayVersion: project.config.packageVersion,
    });
    io.stdout(
      `Successful replay recorded for ${receipt.id}.`,
    );
  }
  if (booleanOption(args.options, 'open')) {
    const port = numberOption(args.options, 'port');
    const editor = stringOption(args.options, 'editor');
    const { model: replayModel, viewer } =
      await createFindingViewer({
        cwd: project.cwd,
        findingsDirectory:
          project.config.receiptsDirectory,
        target: receiptTarget,
        ...(port === undefined ? {} : { port }),
        ...(editor === undefined ? {} : { editor }),
      });
    io.stdout(
      `RuleReplay Viewer ready for ${replayModel.identity.findingId}: ${viewer.url}`,
    );
    io.stdout(
      'Bound to 127.0.0.1 only. Press Ctrl+C to stop.',
    );
    try {
      if (!booleanOption(args.options, 'noBrowser')) {
        await openDefaultBrowser(viewer.url);
      }
      await waitForViewerShutdown(viewer);
    } finally {
      await viewer.close();
    }
  }
  return result.status === 'failed' ? 1 : 0;
};

const openCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const target = args.positionals[0];
  const port = numberOption(args.options, 'port');
  const editor = stringOption(args.options, 'editor');
  const shared = {
    cwd: project.cwd,
    findingsDirectory:
      project.config.receiptsDirectory,
    ...(port === undefined ? {} : { port }),
    ...(editor === undefined ? {} : { editor }),
  };
  const opened = target
    ? await createFindingViewer({
        ...shared,
        target,
      })
    : await createProjectViewer(shared);
  const viewer = opened.viewer;
  io.stdout(
    'model' in opened
      ? `RuleReplay Viewer ready for ${opened.model.identity.findingId}: ${viewer.url}`
      : `RuleReplay Viewer ready with ${String(
          opened.project.model.totals.findings,
        )} finding${
          opened.project.model.totals.findings === 1
            ? ''
            : 's'
        }: ${viewer.url}`,
  );
  io.stdout('Bound to 127.0.0.1 only. Press Ctrl+C to stop.');
  try {
    if (!booleanOption(args.options, 'noBrowser')) {
      await openDefaultBrowser(viewer.url);
    }
    await waitForViewerShutdown(viewer);
  } finally {
    await viewer.close();
  }
  return 0;
};

const reportCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const target = args.positionals[0];
  if (!target) {
    const loaded = await loadProjectViewModel({
      cwd: project.cwd,
      findingsDirectory:
        project.config.receiptsDirectory,
    });
    const outputDirectory = resolve(
      project.cwd,
      stringOption(args.options, 'output') ??
        '.rulereplay/report',
    );
    const written = await writeProjectReport({
      project: loaded,
      outputDirectory,
    });
    io.stdout(
      `Static RuleReplay project report written: ${written.indexPath}`,
    );
    io.stdout(
      `Included ${String(
        written.findingPaths.length,
      )} self-contained finding report${
        written.findingPaths.length === 1 ? '' : 's'
      }.`,
    );
    io.stdout(
      'Review redacted fields and application evidence before sharing.',
    );
    return 0;
  }
  const model = await loadFindingViewModel({
    cwd: project.cwd,
    findingsDirectory: project.config.receiptsDirectory,
    target,
  });
  const output = resolve(
    project.cwd,
    stringOption(args.options, 'output') ??
      `${model.identity.findingId}.html`,
  );
  const written = await writeFindingReport({
    model,
    output,
  });
  io.stdout(
    `Static RuleReplay report written: ${written}`,
  );
  io.stdout(
    'Review redacted fields and application evidence before sharing.',
  );
  return 0;
};

const docsCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const destination = resolve(
    project.cwd,
    stringOption(args.options, 'output') ?? 'rulereplay-laws.md',
  );
  await writeFile(
    destination,
    generateLawDocumentation(project.laws),
    'utf8',
  );
  io.stdout(
    `Generated documentation for ${project.laws.length} law${
      project.laws.length === 1 ? '' : 's'
    }: ${destination}`,
  );
  return 0;
};

const verifyCommand = async (
  project: RuleReplayProject,
  io: CliIo,
): Promise<number> => {
  const plan = configuredPromotionPlan(project);
  const configuredTiers = {
    ...project.tiers,
    ...Object.fromEntries(
      (plan?.tiers ?? []).map(entry => [
        entry.tier.name,
        entry.tier,
      ]),
    ),
  };
  const verification = verifyProject(
    project.laws,
    project.config,
    configuredTiers,
  );
  const replayVerification =
    await verifyFindingReplays(
      project.config.receiptsDirectory,
    );
  for (const warning of verification.warnings) {
    io.stdout(`warning: ${warning}`);
  }
  for (const error of verification.errors) {
    io.stderr(`error: ${error}`);
  }
  for (const error of replayVerification.errors) {
    io.stderr(`error: ${error}`);
  }
  for (const findingId of replayVerification.unreplayed) {
    io.stderr(
      `error: Finding "${findingId}" has never replayed successfully for its current receipt.`,
    );
  }
  if (
    verification.coverage.uncoveredMappings.length ===
      0 &&
    verification.coverage.mappedCriticalLaws ===
      verification.coverage.criticalLaws
  ) {
    io.stdout('No uncovered critical laws.');
  }
  if (replayVerification.ok) {
    io.stdout('No unreplayed findings.');
  }
  if (verification.ok && replayVerification.ok) {
    io.stdout('RuleReplay verification passed.');
    return 0;
  }
  return 1;
};

const investigateCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const id = args.positionals[0];
  if (!id) {
    throw new Error(
      'Usage: rulereplay investigate RULEREPLAY-0001 --agent codex',
    );
  }
  const agentName =
    stringOption(args.options, 'agent') ?? 'codex';
  const moduleName = '@rulereplay/agent';
  const agent = (await import(moduleName)) as {
    generateRepairPacket: (options: {
      finding: string;
      findingsDirectory: string;
      repository: string;
      agent: string;
    }) => Promise<{ directory: string }>;
  };
  const packet = await agent.generateRepairPacket({
    finding: id,
    findingsDirectory: project.config.receiptsDirectory,
    repository: project.cwd,
    agent: agentName,
  });
  io.stdout(`Repair packet ready: ${packet.directory}`);
  return 0;
};

export const cleanupAdapterForDatabaseUrl = (
  connectionString: string,
): {
  moduleName:
    | '@rulereplay/postgres'
    | '@rulereplay/mysql';
  methodName:
    | 'cleanupDisposableDatabases'
    | 'cleanupDisposableMySqlDatabases';
} => {
  const protocol = new URL(connectionString).protocol;
  if (
    protocol === 'postgres:' ||
    protocol === 'postgresql:'
  ) {
    return {
      moduleName: '@rulereplay/postgres',
      methodName: 'cleanupDisposableDatabases',
    };
  }
  if (protocol === 'mysql:') {
    return {
      moduleName: '@rulereplay/mysql',
      methodName:
        'cleanupDisposableMySqlDatabases',
    };
  }
  throw new Error(
    `rulereplay clean does not support database protocol "${protocol}". Use a PostgreSQL or MySQL administrative URL.`,
  );
};

const cleanCommand = async (
  args: ParsedArguments,
  io: CliIo,
): Promise<number> => {
  const connectionString =
    stringOption(args.options, 'databaseUrl') ??
    process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'rulereplay clean requires --database-url or DATABASE_URL.',
    );
  }
  const adapter =
    cleanupAdapterForDatabaseUrl(connectionString);
  const integration = (await import(
    adapter.moduleName
  )) as Partial<
    Record<
      typeof adapter.methodName,
      (options: {
        connectionString: string;
        prefix?: string;
        olderThanMs?: number;
      }) => Promise<string[]>
    >
  >;
  const cleanup = integration[adapter.methodName];
  if (!cleanup) {
    throw new Error(
      `${adapter.moduleName} does not expose ${adapter.methodName}(). Install a compatible RuleReplay adapter.`,
    );
  }
  const olderThanMs = numberOption(
    args.options,
    'olderThanMs',
  );
  if (olderThanMs !== undefined && olderThanMs < 0) {
    throw new Error('--older-than-ms cannot be negative.');
  }
  const removed = await cleanup({
    connectionString,
    prefix:
      stringOption(args.options, 'prefix') ?? 'rulereplay_',
    ...(olderThanMs === undefined
      ? {}
      : { olderThanMs }),
  });
  io.stdout(
    removed.length === 0
      ? 'No abandoned RuleReplay databases found.'
      : `Removed ${removed.length} abandoned database${
          removed.length === 1 ? '' : 's'
        }: ${removed.join(', ')}`,
  );
  return 0;
};

export const helpText = `RuleReplay — executable laws for applications that must agree

Usage:
  rulereplay run [law-id] [--tier pure] [--tag critical]
  rulereplay list
  rulereplay inspect <law-id>
  rulereplay replay <RULEREPLAY-id> [--open]
  rulereplay open [RULEREPLAY-id|path] [--no-browser] [--port 4173]
  rulereplay report [RULEREPLAY-id|path] [--output path]
  rulereplay docs [--output rulereplay-laws.md]
  rulereplay verify
  rulereplay investigate <RULEREPLAY-id> [--agent codex]
  rulereplay clean --database-url <admin-url>
  rulereplay version

Run options:
  --runs <count>     Override generated run count
  --seed <number>    Use a deterministic fast-check seed
  --path <path>      Replay one fast-check counterexample path
  --tier <name>      Select one tier, bypassing a configured promotion plan
  --tag <tag>        Select laws by tag
  --no-cache         Disable successful pure-run caching
  --json             Emit machine-readable run output
  --github-annotations
                     Emit GitHub Actions finding annotations

Viewer options:
  --no-browser       Start the loopback viewer without opening a browser
  --port <port>      Loopback port (default: 4173; use 0 for any free port)
  --editor <command> Source editor executable (or RULEREPLAY_EDITOR)
  --output <path>    Finding HTML or project report directory

Clean options:
  --database-url <url>   Administrative PostgreSQL or MySQL URL
  --prefix <prefix>      Disposable database prefix (default: rulereplay_)
  --older-than-ms <ms>   Minimum age to remove (default: 3600000)
`;

export const CLI_VERSION = RULEREPLAY_VERSION;

export const executeProjectCommand = async (
  project: RuleReplayProject,
  args: ParsedArguments,
  io: CliIo = consoleIo,
): Promise<number> => {
  validateCommandOptions(args);
  switch (args.command) {
    case 'run':
      return runCommand(project, args, io);
    case 'list':
      {
        const tag = stringOption(args.options, 'tag');
        const laws = project.laws.filter(
          law => !tag || law.tags?.includes(tag),
        );
        io.stdout(
          booleanOption(args.options, 'json')
            ? JSON.stringify(
                laws.map(law => ({
                  id: law.id,
                  kind: law.kind,
                  tags: law.tags ?? [],
                })),
                null,
                2,
              )
            : formatLawList(laws),
        );
      }
      return 0;
    case 'inspect': {
      const id = args.positionals[0];
      if (!id) throw new Error('Usage: rulereplay inspect <law-id>');
      io.stdout(
        formatLawInspection(requireLaw(project.laws, id)),
      );
      return 0;
    }
    case 'replay':
      return replayCommand(project, args, io);
    case 'open':
      return openCommand(project, args, io);
    case 'report':
      return reportCommand(project, args, io);
    case 'docs':
      return docsCommand(project, args, io);
    case 'verify':
      return verifyCommand(project, io);
    case 'investigate':
      return investigateCommand(project, args, io);
    case 'clean':
      return cleanCommand(args, io);
    case 'help':
    case '--help':
    case '-h':
      io.stdout(helpText);
      return 0;
    case 'version':
    case '--version':
    case '-v':
      io.stdout(CLI_VERSION);
      return 0;
    default:
      throw new Error(
        `Unknown RuleReplay command "${args.command}".\n\n${helpText}`,
      );
  }
};
