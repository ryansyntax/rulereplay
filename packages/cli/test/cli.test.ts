import {
  mkdtemp,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import {
  clearRegistry,
  defineConfig,
  defineTier,
  invariant,
  promotionPlan,
  pure,
  parity,
  agree,
  readReplaySuccess,
  readReplayResult,
  REPLAY_RESULT_FILE,
  REPLAY_SUCCESS_FILE,
  runLaw,
} from '@rulereplay/core';
import {
  CLI_VERSION,
  executeProjectCommand,
  generateLawDocumentation,
  loadProject,
  numberOption,
  parseArguments,
  runCli,
  verifyProject,
} from '@rulereplay/cli';
import type {
  CliIo,
  RuleReplayProject,
} from '@rulereplay/cli';
import {
  cleanupAdapterForDatabaseUrl,
} from '../src/commands.js';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

const makeIo = (): {
  io: CliIo;
  stdout: string[];
  stderr: string[];
} => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: message => stdout.push(message),
      stderr: message => stderr.push(message),
    },
  };
};

describe('@rulereplay/cli', () => {
  it('routes cleanup only to explicit PostgreSQL and MySQL adapters', () => {
    expect(
      cleanupAdapterForDatabaseUrl(
        'postgresql://localhost/postgres',
      ),
    ).toEqual({
      moduleName: '@rulereplay/postgres',
      methodName: 'cleanupDisposableDatabases',
    });
    expect(
      cleanupAdapterForDatabaseUrl(
        'mysql://localhost/mysql',
      ),
    ).toEqual({
      moduleName: '@rulereplay/mysql',
      methodName:
        'cleanupDisposableMySqlDatabases',
    });
    expect(() =>
      cleanupAdapterForDatabaseUrl(
        'sqlite:///tmp/database.sqlite',
      ),
    ).toThrow(/does not support database protocol/);
  });

  it('parses filters and deterministic replay options', () => {
    expect(
      parseArguments([
        'run',
        'reports.preserve-core',
        '--tier=postgres',
        '--seed',
        '42',
        '--json',
      ]),
    ).toEqual({
      command: 'run',
      positionals: ['reports.preserve-core'],
      options: {
        tier: 'postgres',
        seed: '42',
        json: true,
      },
    });
    expect(() =>
      numberOption(
        parseArguments(['run', '--runs']).options,
        'runs',
      ),
    ).toThrow(/--runs requires a value/);
  });

  it('lists, inspects, runs, verifies, and documents laws', async () => {
    const laws = [
      invariant({
        id: 'compliance.never-false-green',
        description: 'Missing work is never green.',
        tags: ['critical'],
        covers: ['compliance-status'],
        given: { missing: true },
        run: world => (world.missing ? 'RED' : 'GREEN'),
        must: ({ result }) => {
          if (result === 'GREEN') throw new Error('false green');
        },
      }),
      parity({
        id: 'reports.preserve-compliance',
        description: 'Reports and core agree.',
        given: 'RED',
        authorities: {
          core: value => value,
          report: value => value,
        },
        must: agree(),
      }),
    ];
    const directory = await mkdtemp(join(tmpdir(), 'rulereplay-cli-'));
    const config = defineConfig({
      receiptsDirectory: join(directory, 'findings'),
      cacheDirectory: join(directory, 'cache'),
      performance: { cache: false },
    });
    const project: RuleReplayProject = {
      cwd: directory,
      config,
      tiers: {},
      laws,
      lawFiles: [],
    };

    const listed = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['list']),
        listed.io,
      ),
    ).toBe(0);
    expect(listed.stdout.join('\n')).toContain(
      'compliance.never-false-green',
    );

    const jsonList = makeIo();
    await executeProjectCommand(
      project,
      parseArguments([
        'list',
        '--tag',
        'critical',
        '--json',
      ]),
      jsonList.io,
    );
    expect(JSON.parse(jsonList.stdout[0]!)).toEqual([
      expect.objectContaining({
        id: 'compliance.never-false-green',
      }),
    ]);

    const inspected = makeIo();
    await executeProjectCommand(
      project,
      parseArguments([
        'inspect',
        'reports.preserve-compliance',
      ]),
      inspected.io,
    );
    expect(inspected.stdout.join('\n')).toContain('"authorities"');

    const ran = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments([
          'run',
          '--tag',
          'critical',
          '--runs',
          '2',
          '--seed',
          '5',
        ]),
        ran.io,
      ),
    ).toBe(0);
    expect(ran.stdout.join('\n')).toContain(
      'No contradictions found.',
    );

    const verified = verifyProject(laws, config);
    expect(verified.ok).toBe(true);

    const docs = makeIo();
    await executeProjectCommand(
      project,
      parseArguments([
        'docs',
        '--output',
        'assurance.md',
      ]),
      docs.io,
    );
    expect(
      await readFile(join(directory, 'assurance.md'), 'utf8'),
    ).toContain('## compliance.never-false-green');
    expect(generateLawDocumentation(laws)).toContain(
      'Reports and core agree.',
    );
  });

  it('fails closed when a realistic tier has no adapter', async () => {
    const law = invariant({
      id: 'database.must-be-real',
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const directory = await mkdtemp(join(tmpdir(), 'rulereplay-cli-'));
    const project: RuleReplayProject = {
      cwd: directory,
      config: defineConfig({}),
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    await expect(
      executeProjectCommand(
        project,
        parseArguments(['run', '--tier', 'postgres']),
        makeIo().io,
      ),
    ).rejects.toThrow(/refuses to relabel a pure run/);
    await expect(
      executeProjectCommand(
        project,
        parseArguments(['run', '--tier', 'route']),
        makeIo().io,
      ),
    ).rejects.toThrow(/explicit adapter/);
  });

  it('executes a configured multi-tier promotion plan and reports one product summary', async () => {
    const events: string[] = [];
    const modelTier = defineTier({
      name: 'model',
      async execute(input) {
        events.push(input.law.id);
        return input.execute();
      },
    });
    const laws = [
      invariant({
        id: 'plan.always-promotes',
        given: { valid: true },
        run: world => world.valid,
        must: ({ result }) => {
          expect(result).toBe(true);
        },
      }),
      invariant({
        id: 'plan.only-promotes-counterexamples',
        given: { valid: true },
        tiers: {
          model: {
            promote: 'minimal-counterexamples',
          },
        },
        run: world => world.valid,
        must: ({ result }) => {
          expect(result).toBe(true);
        },
      }),
    ];
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-plan-'),
    );
    const project: RuleReplayProject = {
      cwd: directory,
      config: defineConfig({
        receiptsDirectory: join(
          directory,
          'findings',
        ),
        cacheDirectory: join(directory, 'cache'),
        performance: { cache: false },
      }),
      tiers: { model: modelTier },
      promotionPlan: promotionPlan({
        name: 'critical assurance',
        tiers: [
          pure(),
          {
            tier: modelTier,
            concurrency: 1,
          },
        ],
      }),
      laws,
      lawFiles: [],
    };

    const json = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments([
          'run',
          '--runs',
          '2',
          '--seed',
          '19',
          '--json',
        ]),
        json.io,
      ),
    ).toBe(0);
    const report = JSON.parse(json.stdout[0]!) as {
      version: number;
      plan: string | null;
      laws: {
        total: number;
        byKind: Record<string, number>;
      };
      tiers: Array<{
        tier: string;
        laws: {
          passed: number;
          skipped: number;
        };
        cases: {
          passed: number;
        };
      }>;
      cache: {
        hitRate: number | null;
      };
      results: Array<{
        lawId: string;
        tier: string;
        status: string;
        seed: number;
      }>;
      findings: unknown[];
    };
    expect(report).toEqual(
      expect.objectContaining({
        version: 1,
        plan: 'critical assurance',
        laws: {
          total: 2,
          byKind: {
            invariant: 2,
          },
        },
        cache: expect.objectContaining({
          hitRate: null,
        }),
        findings: [],
      }),
    );
    expect(report.tiers).toEqual([
      expect.objectContaining({
        tier: 'pure',
        laws: expect.objectContaining({
          passed: 2,
          skipped: 0,
        }),
        cases: expect.objectContaining({
          passed: 4,
        }),
      }),
      expect.objectContaining({
        tier: 'model',
        laws: expect.objectContaining({
          passed: 1,
          skipped: 1,
        }),
        cases: expect.objectContaining({
          passed: 2,
        }),
      }),
    ]);
    expect(report.results).toHaveLength(4);
    expect(report.results).toContainEqual(
      expect.objectContaining({
        lawId: 'plan.only-promotes-counterexamples',
        tier: 'model',
        status: 'skipped',
        seed: 19,
      }),
    );
    expect(events).toEqual([
      'plan.always-promotes',
      'plan.always-promotes',
    ]);

    const human = makeIo();
    await executeProjectCommand(
      project,
      parseArguments([
        'run',
        '--runs',
        '1',
        '--seed',
        '19',
      ]),
      human.io,
    );
    expect(human.stdout[0]).toContain(
      'Plan: critical assurance',
    );
    expect(human.stdout[0]).toContain('Laws: 2');
    expect(human.stdout[0]).toContain('Pure');
    expect(human.stdout[0]).toContain('Model');
    expect(human.stdout[0]).toContain(
      'Cache hit rate: n/a',
    );
    expect(human.stdout[0]).toContain('Findings: 0');

    const explicitTier = makeIo();
    await executeProjectCommand(
      project,
      parseArguments([
        'run',
        '--tier',
        'pure',
        '--runs',
        '1',
        '--json',
      ]),
      explicitTier.io,
    );
    const singleTierReport = JSON.parse(
      explicitTier.stdout[0]!,
    ) as {
      plan: string | null;
      tiers: Array<{ tier: string }>;
    };
    expect(singleTierReport.plan).toBeNull();
    expect(singleTierReport.tiers).toEqual([
      expect.objectContaining({ tier: 'pure' }),
    ]);
  });

  it('validates options and declared realistic tier coverage', async () => {
    const law = invariant({
      id: 'database.declared-tier-needs-adapter',
      given: true,
      tiers: {
        postgres: {
          runs: 2,
        },
      },
      run: value => value,
      must: () => undefined,
    });
    const config = defineConfig({});
    expect(verifyProject([law], config).errors).toContain(
      'Law "database.declared-tier-needs-adapter" declares realistic tier "postgres" without a configured adapter.',
    );
    expect(
      verifyProject([law], config, {
        postgres: defineTier({
          name: 'postgres',
        }),
      }).ok,
    ).toBe(true);

    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-'),
    );
    const project: RuleReplayProject = {
      cwd: directory,
      config,
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    await expect(
      executeProjectCommand(
        project,
        parseArguments(['run', '--unknown']),
        makeIo().io,
      ),
    ).rejects.toThrow(/Unknown option/);
    await expect(
      executeProjectCommand(
        project,
        parseArguments(['run', '--path', '0:0']),
        makeIo().io,
      ),
    ).rejects.toThrow(/requires one law id/);
  });

  it('fails verification for uncovered critical mappings', async () => {
    const law = invariant({
      id: 'coverage.compliance-is-explicit',
      tags: ['critical'],
      covers: ['compliance-status'],
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-coverage-'),
    );
    const config = defineConfig({
      receiptsDirectory: join(directory, 'findings'),
      criticalCoverage: [
        'compliance-status',
        'audit-trail',
      ],
    });
    const verification = verifyProject([law], config);
    expect(verification.coverage).toEqual({
      criticalLaws: 1,
      mappedCriticalLaws: 1,
      requiredMappings: 2,
      coveredMappings: ['compliance-status'],
      uncoveredMappings: ['audit-trail'],
    });
    expect(verification.errors).toContain(
      'Critical coverage mapping "audit-trail" is not covered by any law.',
    );

    const project: RuleReplayProject = {
      cwd: directory,
      config,
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    const io = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['verify']),
        io.io,
      ),
    ).toBe(1);
    expect(io.stderr).toContain(
      'error: Critical coverage mapping "audit-trail" is not covered by any law.',
    );
    expect(io.stdout).toContain(
      'No unreplayed findings.',
    );
    expect(io.stdout).not.toContain(
      'No uncovered critical laws.',
    );
  });

  it('replays without creating duplicate finding directories', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-replay-'),
    );
    const config = defineConfig({
      receiptsDirectory: join(directory, 'findings'),
      cacheDirectory: join(directory, 'cache'),
      performance: { cache: false },
    });
    const law = invariant({
      id: 'replay.original-finding-only',
      given: 1,
      run: value => value,
      must: () => {
        throw new Error('still failing');
      },
    });
    const first = await runLaw(law, {
      runs: 1,
      seed: 8,
      config,
      cache: false,
    });
    const project: RuleReplayProject = {
      cwd: directory,
      config,
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    const io = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments([
          'replay',
          first.finding!.receipt.id,
        ]),
        io.io,
      ),
    ).toBe(1);
    expect(
      await readdir(config.receiptsDirectory),
    ).toHaveLength(1);
    const replayResult = await readReplayResult(
      join(
        config.receiptsDirectory,
        first.finding!.receipt.id,
        REPLAY_RESULT_FILE,
      ),
    );
    expect(replayResult.outcome).toBe('reproduced');
  });

  it('emits source-bound GitHub Actions annotations for failed laws', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-annotations-'),
    );
    const law = invariant({
      id: 'annotations.failed-law-is-actionable',
      source: 'src/orders.ts:12:4',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('order authorities disagree');
      },
    });
    const project: RuleReplayProject = {
      cwd: directory,
      config: defineConfig({
        receiptsDirectory: join(directory, 'findings'),
        cacheDirectory: join(directory, 'cache'),
        performance: { cache: false },
      }),
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    const io = makeIo();

    expect(
      await executeProjectCommand(
        project,
        parseArguments([
          'run',
          law.id,
          '--runs',
          '1',
          '--github-annotations',
        ]),
        io.io,
      ),
    ).toBe(1);
    expect(
      io.stdout.find(message =>
        message.startsWith('::error '),
      ),
    ).toContain(
      'file=src/orders.ts,line=12,col=4',
    );
    expect(io.stdout.join('\n')).toContain(
      'npx rulereplay replay RULEREPLAY-',
    );
  });

  it('prints the original and minimal proof after shrinking', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-shrink-summary-'),
    );
    const law = invariant({
      id: 'summary.shrink-is-visible',
      given: fc.integer({
        min: 1,
        max: 100,
      }),
      run: value => ({
        value,
        noise: Array.from(
          { length: value },
          (_, index) => index,
        ),
      }),
      must: () => {
        throw new Error('generated value is forbidden');
      },
    });
    const project: RuleReplayProject = {
      cwd: directory,
      config: defineConfig({
        receiptsDirectory: join(
          directory,
          'findings',
        ),
        cacheDirectory: join(directory, 'cache'),
        performance: { cache: false },
      }),
      tiers: {},
      laws: [law],
      lawFiles: [],
    };
    const io = makeIo();

    expect(
      await executeProjectCommand(
        project,
        parseArguments([
          'run',
          law.id,
          '--runs',
          '1',
          '--seed',
          '42',
        ]),
        io.io,
      ),
    ).toBe(1);
    expect(io.stdout.join('\n')).toContain(
      'Reduced from:',
    );
    expect(io.stdout.join('\n')).toContain(
      'To:',
    );
    expect(io.stdout.join('\n')).toContain(
      'Shrink:',
    );
  });

  it('records successful replay evidence and verifies it against the exact receipt', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-replay-state-'),
    );
    const config = defineConfig({
      receiptsDirectory: join(directory, 'findings'),
      cacheDirectory: join(directory, 'cache'),
      performance: { cache: false },
    });
    const failing = invariant({
      id: 'replay.fixed-contradiction',
      given: { repaired: false },
      run: world => world.repaired,
      must: () => {
        throw new Error('repair required');
      },
    });
    const original = await runLaw(failing, {
      runs: 1,
      seed: 23,
      config,
      cache: false,
    });
    const findingId = original.finding!.receipt.id;
    clearRegistry();
    const fixed = invariant({
      id: failing.id,
      given: { repaired: true },
      run: world => world.repaired,
      must: ({ result }) => {
        expect(result).toBe(false);
      },
    });
    const project: RuleReplayProject = {
      cwd: directory,
      config,
      tiers: {},
      laws: [fixed],
      lawFiles: [],
    };

    const before = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['verify']),
        before.io,
      ),
    ).toBe(1);
    expect(before.stderr.join('\n')).toContain(
      `${findingId}" has never replayed successfully`,
    );

    const replayed = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['replay', findingId]),
        replayed.io,
      ),
    ).toBe(0);
    expect(replayed.stdout).toContain(
      `Successful replay recorded for ${findingId}.`,
    );
    const evidencePath = join(
      config.receiptsDirectory,
      findingId,
      REPLAY_SUCCESS_FILE,
    );
    const evidence = await readReplaySuccess(
      evidencePath,
    );
    expect(evidence).toEqual(
      expect.objectContaining({
        version: 1,
        findingId,
        lawId: fixed.id,
        receiptFingerprint: expect.stringMatching(
          /^[a-f0-9]{64}$/,
        ),
      }),
    );
    expect(
      (await stat(evidencePath)).mode & 0o777,
    ).toBe(0o600);
    expect(
      (
        await readReplayResult(
          join(
            config.receiptsDirectory,
            findingId,
            REPLAY_RESULT_FILE,
          ),
        )
      ).outcome,
    ).toBe('passed-after-repair');

    const verified = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['verify']),
        verified.io,
      ),
    ).toBe(0);
    expect(verified.stdout).toContain(
      'No unreplayed findings.',
    );
    expect(verified.stdout).toContain(
      'RuleReplay verification passed.',
    );

    const evidenceSource = JSON.parse(
      await readFile(evidencePath, 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      evidencePath,
      JSON.stringify({
        ...evidenceSource,
        version: 2,
      }),
    );
    const futureEvidence = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['verify']),
        futureEvidence.io,
      ),
    ).toBe(1);
    expect(futureEvidence.stderr.join('\n')).toContain(
      'Unsupported RuleReplay replay-success evidence version',
    );
    await writeFile(
      evidencePath,
      JSON.stringify(evidenceSource),
    );

    const receiptPath = join(
      config.receiptsDirectory,
      findingId,
      'receipt.json',
    );
    const receipt = JSON.parse(
      await readFile(receiptPath, 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      receiptPath,
      JSON.stringify({
        ...receipt,
        description: 'changed receipt evidence',
      }),
    );
    const stale = makeIo();
    expect(
      await executeProjectCommand(
        project,
        parseArguments(['verify']),
        stale.io,
      ),
    ).toBe(1);
    expect(stale.stderr.join('\n')).toContain(
      'stale or mismatched replay-success evidence',
    );
  });

  it('reports its version without requiring a RuleReplay project', async () => {
    const io = makeIo();
    expect(
      await runCli(['version'], {
        cwd: '/path/that/does/not/exist',
        io: io.io,
      }),
    ).toBe(0);
    expect(io.stdout).toEqual([CLI_VERSION]);
  });

  it('auto-discovers rulereplay.php, runs its laws, and owns worker cleanup', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-php-'),
    );
    await writeFile(
      join(directory, 'rulereplay.php'),
      `<?php

declare(strict_types=1);

use RuleReplay\\Assert;
use RuleReplay\\Context\\InvariantContext;
use RuleReplay\\Generators;
use RuleReplay\\Invariant;
use RuleReplay\\Project;

return new Project(
    name: 'cli-php-fixture',
    laws: [
        new Invariant(
            id: 'php.cli-auto-discovers',
            given: Generators::integer(0, 10),
            run: static fn (int $world): int => $world * 2,
            must: static function (InvariantContext $context): void {
                Assert::true($context->result % 2 === 0);
            },
        ),
    ],
);
`,
    );

    const loaded = await loadProject({ cwd: directory });
    expect(loaded.laws.map(law => law.id)).toEqual([
      'php.cli-auto-discovers',
    ]);
    expect(loaded.lawFiles).toContain(
      join(directory, 'rulereplay.php'),
    );
    expect(loaded.environment).toEqual(
      expect.objectContaining({
        phpProject: 'cli-php-fixture',
        phpProtocolVersion: 1,
      }),
    );
    await loaded.close?.();
    await loaded.close?.();

    const io = makeIo();
    expect(
      await runCli(
        [
          'run',
          'php.cli-auto-discovers',
          '--runs',
          '2',
          '--seed',
          '17',
        ],
        {
          cwd: directory,
          io: io.io,
        },
      ),
    ).toBe(0);
    expect(io.stderr).toEqual([]);
    expect(io.stdout.join('\n')).toContain(
      'No contradictions found.',
    );
  }, 15_000);

  it('allows automatic PHP discovery to be disabled explicitly', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-no-php-'),
    );
    await writeFile(
      join(directory, 'rulereplay.php'),
      '<?php throw new RuntimeException("must not load");',
    );
    await writeFile(
      join(directory, 'rulereplay.config.mjs'),
      'export default { laws: [], php: false };',
    );

    const project = await loadProject({ cwd: directory });
    expect(project.laws).toEqual([]);
    expect(project.environment).toBeUndefined();
    await project.close?.();
  });

  it('loads promotion plans as runtime project configuration without polluting core config', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-cli-project-plan-'),
    );
    await writeFile(
      join(directory, 'rulereplay.config.mjs'),
      `const pureTier = Object.freeze({
  __ruleReplayTier: true,
  name: 'pure',
});

export default {
  laws: [],
  tiers: {
    pure: pureTier,
  },
  promotionPlan: Object.freeze({
    __ruleReplayPromotionPlan: true,
    version: 1,
    name: 'loaded plan',
    tiers: Object.freeze([
      Object.freeze({ tier: pureTier }),
    ]),
  }),
};
`,
    );

    const project = await loadProject({
      cwd: directory,
    });
    expect(project.promotionPlan).toEqual(
      expect.objectContaining({
        name: 'loaded plan',
      }),
    );
    expect(project.tiers).toHaveProperty('pure');
    expect(project.config.tiers).toBeUndefined();
    expect(
      'promotionPlan' in project.config,
    ).toBe(false);
  });
});
