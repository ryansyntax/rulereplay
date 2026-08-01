import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import {
  clearRegistry,
  executeLawCase,
  noopRuleReplayProbe,
  replayLaw,
  runLaw,
} from '@rulereplay/core';
import type {
  AnyLaw,
  LawRunResult,
} from '@rulereplay/core';
import {
  loadPhpProject,
} from '@rulereplay/php';
import type {
  PhpProject,
  PhpProjectOptions,
} from '@rulereplay/php';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

const fromTest = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));

const isArbitrary = (
  value: unknown,
): value is fc.Arbitrary<unknown> =>
  value !== null &&
  typeof value === 'object' &&
  typeof Reflect.get(value, 'generate') === 'function';

const workerPath = fromTest(
  '../../../bindings/php/bin/rulereplay-worker',
);
const fixturePath = fromTest(
  '../../../bindings/php/tests/fixtures/project.php',
);
const failingFixturePath = fromTest(
  '../../../bindings/php/tests/fixtures/failing-project.php',
);
const reliabilityFixturePath = fromTest(
  '../../../bindings/php/tests/fixtures/reliability-project.php',
);
const urlShortenerExamplePath = fromTest(
  '../../../examples/php-url-shortener/rulereplay.php',
);

let openProject: PhpProject | undefined;

const loadFixture = async (
  project: string,
  options: Partial<PhpProjectOptions> = {},
): Promise<PhpProject> => {
  openProject = await loadPhpProject({
    project,
    workerPath,
    workers: 2,
    requestTimeoutMs: 2_000,
    ...options,
  });
  return openProject;
};

const run = (
  law: AnyLaw,
): Promise<LawRunResult> =>
  runLaw(law, {
    cache: false,
    receipts: false,
    runs: 3,
    seed: 73,
  });

beforeEach(() => {
  clearRegistry();
  openProject = undefined;
});

afterEach(async () => {
  await openProject?.close();
  openProject = undefined;
  clearRegistry();
});

describe('PHP project bridge', () => {
  it('executes every RuleReplay law kind through persistent PHP workers', async () => {
    const project = await loadFixture(fixturePath);

    expect(project.manifest.laws.map(law => law.kind)).toEqual([
      'invariant',
      'metamorph',
      'parity',
      'atomic',
      'race',
    ]);
    expect(project.environment).toEqual(
      expect.objectContaining({
        phpProtocolVersion: 1,
        phpProject: 'php-sdk-fixture',
      }),
    );

    const results: LawRunResult[] = [];
    for (const law of project.laws) {
      results.push(await run(law));
    }

    expect(
      results.map(result => [
        result.law.kind,
        result.status,
      ]),
    ).toEqual([
      ['invariant', 'passed'],
      ['metamorph', 'passed'],
      ['parity', 'passed'],
      ['atomic', 'passed'],
      ['race', 'passed'],
    ]);
  }, 15_000);

  it('preserves fast-check shrinking and RuleReplay receipt replay', async () => {
    const project = await loadFixture(failingFixturePath);
    const [law] = project.laws;
    expect(law).toBeDefined();

    const original = await runLaw(law!, {
      cache: false,
      receipts: false,
      runs: 25,
      seed: 91,
    });

    expect(original.status).toBe('failed');
    expect(original.finding?.receipt.world).toBe(1);
    expect(
      original.finding?.receipt.error.message,
    ).toContain(
      'Expected the deliberately broken result to be zero.',
    );
    expect(
      original.finding?.receipt.shrinkCount,
    ).toBeGreaterThanOrEqual(0);

    const replayed = await replayLaw(
      law!,
      original.finding!.receipt,
      {
        cache: false,
        receipts: false,
      },
    );

    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toBe(1);
    expect(replayed.finding?.receipt.seed).toBe(
      original.finding?.receipt.seed,
    );
  });

  it('converts a stuck PHP callback into a bounded law failure', async () => {
    const project = await loadFixture(
      reliabilityFixturePath,
      {
        requestTimeoutMs: 50,
      },
    );
    const law = project.laws.find(
      candidate => candidate.id === 'php.worker-times-out',
    );
    expect(law).toBeDefined();

    const result = await run(law!);

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'timed out after 50ms',
    );
  });

  it('rejects callback stdout instead of corrupting protocol messages', async () => {
    const project = await loadFixture(
      reliabilityFixturePath,
    );
    const law = project.laws.find(
      candidate =>
        candidate.id === 'php.stdout-noise-fails-closed',
    );
    expect(law).toBeDefined();

    const result = await run(law!);

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'callbacks must not write to stdout',
    );
  });

  it('keeps the complete PHP URL-shortener example executable', async () => {
    const project = await loadFixture(
      urlShortenerExamplePath,
    );

    const results = [];
    for (const law of project.laws) {
      results.push(await run(law));
    }

    expect(results).toHaveLength(5);
    expect(
      results.map(result => result.status),
    ).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
      'passed',
    ]);
  }, 15_000);

  it('proves the PHP URL-shortener atomic example rolls back both effects', async () => {
    const project = await loadFixture(
      urlShortenerExamplePath,
    );
    const law = project.laws.find(
      candidate =>
        candidate.id ===
        'links.create-and-audit-commit-together',
    );
    if (!law || law.kind !== 'atomic') {
      throw new Error(
        'The URL-shortener atomic law was not loaded.',
      );
    }
    const given: unknown = law.given;
    if (!isArbitrary(given)) {
      throw new Error(
        'The URL-shortener atomic law requires a generated world.',
      );
    }
    const [world] = fc.sample(
      given,
      {
        seed: 73,
        numRuns: 1,
      },
    );
    if (world === undefined) {
      throw new Error(
        'The URL-shortener generator returned no world.',
      );
    }

    const execution = await executeLawCase(
      law,
      world,
      {
        lawId: law.id,
        tier: 'pure',
        run: 0,
        seed: 73,
        probe: noopRuleReplayProbe,
      },
    );

    expect(execution.observations).toEqual({
      initial: {
        links: [],
        audit: [],
      },
      success: {
        links: [
          expect.objectContaining({
            slug: expect.any(String),
            target: expect.any(String),
          }),
        ],
        audit: [
          expect.objectContaining({
            event: 'link.created',
            slug: expect.any(String),
          }),
        ],
      },
      attempts: [
        expect.objectContaining({
          failpoint: 'after-link-write',
          hit: true,
          returned: false,
          observation: {
            links: [],
            audit: [],
          },
        }),
      ],
    });
  }, 15_000);

  it('admits concurrent race cases without cross-slot queue deadlocks', async () => {
    const project = await loadFixture(fixturePath);
    const law = project.laws.find(
      candidate => candidate.kind === 'race',
    );
    expect(law).toBeDefined();

    const results = await Promise.all(
      [11, 12, 13, 14].map(seed =>
        runLaw(law!, {
          cache: false,
          receipts: false,
          runs: 2,
          seed,
        }),
      ),
    );

    expect(
      results.map(result => result.status),
    ).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
    ]);
  }, 15_000);
});
