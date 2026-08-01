import { parseArguments, stringOption } from './args.js';
import { consoleIo, executeProjectCommand } from './commands.js';
import type { CliIo } from './commands.js';
import { loadProject } from './project.js';

export const runCli = async (
  argv: readonly string[] = process.argv.slice(2),
  options: {
    cwd?: string;
    io?: CliIo;
  } = {},
): Promise<number> => {
  const io = options.io ?? consoleIo;
  const args = parseArguments(argv);
  try {
    if (
      args.command === 'help' ||
      args.command === '--help' ||
      args.command === '-h'
    ) {
      const { helpText } = await import('./commands.js');
      io.stdout(helpText);
      return 0;
    }
    if (
      args.command === 'version' ||
      args.command === '--version' ||
      args.command === '-v'
    ) {
      const { CLI_VERSION } = await import('./commands.js');
      io.stdout(CLI_VERSION);
      return 0;
    }
    const project = await loadProject({
      cwd: options.cwd,
      configPath: stringOption(args.options, 'config'),
    });
    try {
      return await executeProjectCommand(
        project,
        args,
        io,
      );
    } finally {
      await project.close?.();
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);
    io.stderr(`RuleReplay error: ${message}`);
    return 2;
  }
};

export {
  booleanOption,
  numberOption,
  parseArguments,
  stringOption,
} from './args.js';
export type {
  ParsedArguments,
} from './args.js';
export {
  CLI_VERSION,
  consoleIo,
  executeProjectCommand,
  formatGitHubAnnotations,
  helpText,
} from './commands.js';
export type {
  CliIo,
} from './commands.js';
export {
  createRunReport,
  formatLawInspection,
  formatLawList,
  formatRunSummary,
  generateLawDocumentation,
} from './format.js';
export type {
  LawResultReport,
  RunReport,
  TierRunReport,
} from './format.js';
export {
  findConfig,
  loadProject,
} from './project.js';
export type {
  ConfiguredPromotionPlan,
  RuleReplayPhpProjectDefinition,
  RuleReplayProject,
  RuleReplayProjectDefinition,
} from './project.js';
export {
  verifyProject,
} from './verify.js';
export type {
  Verification,
  VerificationCoverage,
} from './verify.js';
export {
  verifyFindingReplays,
} from './replay-verification.js';
export type {
  FindingReplayVerification,
} from './replay-verification.js';
export {
  createProjectViewer,
  createFindingViewer,
  loadFindingViewModel,
  loadProjectViewModel,
  openDefaultBrowser,
  resolveFindingLocation,
  startFindingViewerServer,
  waitForViewerShutdown,
  writeFindingReport,
  writeProjectReport,
} from './viewer.js';
export type {
  FindingLocation,
  FindingViewerServer,
  LoadedProjectViewModel,
} from './viewer.js';
