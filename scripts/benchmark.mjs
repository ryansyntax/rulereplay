import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  randomUUID,
} from 'node:crypto';
import {
  availableParallelism,
  cpus,
  totalmem,
} from 'node:os';
import {
  dirname,
  join,
  resolve,
} from 'node:path';
import {
  performance,
} from 'node:perf_hooks';
import {
  fileURLToPath,
} from 'node:url';
import * as fc from 'fast-check';
import {
  MemoryCache,
  aggregateRunMetrics,
  clearRegistry,
  invariant,
  model,
  promotionPlan,
  pure,
  runLaw,
  runPromotionPlan,
} from '../packages/core/dist/index.js';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const config = JSON.parse(
  await readFile(
    join(root, 'config', 'benchmarks.json'),
    'utf8',
  ),
);
const enforce = process.argv.includes('--enforce');
const requirePostgres = process.argv.includes(
  '--require-postgres',
);
const requireMySql = process.argv.includes(
  '--require-mysql',
);
const unknownArguments = process.argv
  .slice(2)
  .filter(
    argument =>
      ![
        '--enforce',
        '--require-postgres',
        '--require-mysql',
      ].includes(
        argument,
      ),
  );
if (unknownArguments.length > 0) {
  throw new Error(
    `Unknown benchmark argument(s): ${unknownArguments.join(', ')}.`,
  );
}

const positiveInteger = (value, label) => {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(
      `Invalid benchmark config: ${label} must be a positive integer.`,
    );
  }
};
if (config.schemaVersion !== 1) {
  throw new Error(
    'Invalid benchmark config: schemaVersion must be 1.',
  );
}
positiveInteger(config.seed, 'seed');
for (const [group, fields] of Object.entries({
  pure: ['warmups', 'samples', 'runsPerSample'],
  cache: ['runs'],
  shrink: ['warmups', 'samples'],
  promotion: [
    'warmups',
    'samples',
    'laws',
    'runsPerTier',
    'concurrency',
  ],
  postgresql: ['warmups', 'samples'],
  mysql: ['warmups', 'samples'],
})) {
  for (const field of fields) {
    positiveInteger(
      config[group]?.[field],
      `${group}.${field}`,
    );
  }
}
for (const name of [
  'pureMedianCasesPerSecond',
  'cacheHitRate',
  'shrinkMedianDurationMs',
  'promotionMedianWallDurationMs',
  'postgresMedianReadyDurationMs',
  'mysqlMedianReadyDurationMs',
]) {
  const value = config.guardrails?.[name];
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    throw new Error(
      `Invalid benchmark config: guardrails.${name} must be a finite non-negative number.`,
    );
  }
}

const rounded = value =>
  Math.round(value * 1_000) / 1_000;
const median = values => {
  if (values.length === 0) {
    throw new Error('Cannot calculate an empty median.');
  }
  const ordered = [...values].sort(
    (left, right) => left - right,
  );
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0
    ? (ordered[middle - 1] + ordered[middle]) / 2
    : ordered[middle];
};
const summarize = values => ({
  samples: values.map(rounded),
  minimum: rounded(Math.min(...values)),
  median: rounded(median(values)),
  maximum: rounded(Math.max(...values)),
});
const sample = async (
  warmups,
  samples,
  measure,
) => {
  for (let index = 0; index < warmups; index += 1) {
    await measure(index, true);
  }
  const values = [];
  for (let index = 0; index < samples; index += 1) {
    values.push(await measure(index, false));
  }
  return values;
};

clearRegistry();
const pureLaw = invariant({
  id: 'benchmark.pure-arithmetic-preserves-integers',
  given: fc.record({
    left: fc.integer(),
    right: fc.integer(),
  }),
  run: world => ({
    sum: world.left + world.right,
    difference: world.left - world.right,
  }),
  must: ({ result }) => {
    if (
      !Number.isInteger(result.sum) ||
      !Number.isInteger(result.difference)
    ) {
      throw new Error(
        'Integer arithmetic left the integer domain.',
      );
    }
  },
});

const pureThroughput = await sample(
  config.pure.warmups,
  config.pure.samples,
  async index => {
    const result = await runLaw(pureLaw, {
      runs: config.pure.runsPerSample,
      seed: config.seed + index,
      cache: false,
      receipts: false,
    });
    if (result.status !== 'passed') {
      throw new Error(
        `Pure benchmark failed: ${result.finding?.receipt.error.message ?? result.status}.`,
      );
    }
    return result.metrics.throughputPerSecond;
  },
);

let cacheExecutions = 0;
const cacheLaw = invariant({
  id: 'benchmark.known-success-cache-is-semantic',
  behaviorFingerprint: 'benchmark-known-success:v1',
  given: fc.integer(),
  run: value => {
    cacheExecutions += 1;
    return value;
  },
  must: () => undefined,
});
const cache = new MemoryCache();
const cacheOptions = {
  runs: config.cache.runs,
  seed: config.seed,
  cache,
  receipts: false,
};
const cacheFirst = await runLaw(
  cacheLaw,
  cacheOptions,
);
const executionsAfterFirst = cacheExecutions;
const cacheStartedAt = performance.now();
const cacheSecond = await runLaw(
  cacheLaw,
  cacheOptions,
);
const cacheWallDurationMs =
  performance.now() - cacheStartedAt;
if (
  cacheFirst.status !== 'passed' ||
  cacheSecond.status !== 'cached' ||
  cacheExecutions !== executionsAfterFirst
) {
  throw new Error(
    'Known-success cache benchmark did not bypass execution.',
  );
}

const shrinkLaw = invariant({
  id: 'benchmark.counterexample-shrinks-to-one',
  given: fc.integer({
    min: 1,
    max: 1_000_000,
  }),
  run: value => value,
  must: ({ result }) => {
    if (result > 0) {
      throw new Error('positive counterexample');
    }
  },
});
const shrinkDurations = await sample(
  config.shrink.warmups,
  config.shrink.samples,
  async index => {
    const result = await runLaw(shrinkLaw, {
      runs: 100,
      seed: config.seed + index,
      cache: false,
      receipts: false,
    });
    if (
      result.status !== 'failed' ||
      result.finding?.receipt.shrink.final.world !==
        1 ||
      result.finding.receipt.shrink.count < 1
    ) {
      throw new Error(
        'Shrink benchmark did not find the expected minimal counterexample.',
      );
    }
    return result.metrics.shrinkDurationMs;
  },
);

const promotionLaws = Array.from(
  {
    length: config.promotion.laws,
  },
  (_, index) =>
    invariant({
      id: `benchmark.promotion-${String(index + 1).padStart(2, '0')}`,
      given: fc.integer(),
      run: value => value,
      must: () => undefined,
    }),
);
const plan = promotionPlan({
  name: 'benchmark pure-to-model',
  tiers: [
    {
      tier: pure(),
      concurrency: config.promotion.concurrency,
    },
    {
      tier: model(),
      concurrency: config.promotion.concurrency,
    },
  ],
});
let promotionMetrics;
const promotionDurations = await sample(
  config.promotion.warmups,
  config.promotion.samples,
  async index => {
    const startedAt = performance.now();
    const results = await runPromotionPlan(
      promotionLaws,
      {
        plan,
        runs: config.promotion.runsPerTier,
        seed: config.seed + index,
        cache: false,
        receipts: false,
        config: {
          performance: {
            pureWorkers: config.promotion.concurrency,
          },
        },
      },
    );
    const durationMs = performance.now() - startedAt;
    if (
      results.length !==
        config.promotion.laws * 2 ||
      results.some(result => result.status !== 'passed')
    ) {
      throw new Error(
        'Promotion benchmark did not complete every law and tier.',
      );
    }
    promotionMetrics = aggregateRunMetrics(results);
    return durationMs;
  },
);

const benchmarkPostgres = async connectionString => {
  const {
    createDatabaseTemplate,
    withPostgresClient,
  } = await import(
    '../packages/postgres/dist/index.js'
  );
  const template = await createDatabaseTemplate({
    connectionString,
    prefix: 'rulereplay_benchmark_template_',
    async migrate(database) {
      await withPostgresClient(
        database.connectionString,
        client =>
          client
            .query(
              'CREATE TABLE benchmark_ready (id integer PRIMARY KEY)',
            )
            .then(() => undefined),
      );
    },
  });
  const measureClone = async () => {
    const startedAt = performance.now();
    const clone = await template.clone({
      prefix: 'rulereplay_benchmark_case_',
    });
    try {
      await withPostgresClient(
        clone.connectionString,
        client =>
          client
            .query(
              'SELECT count(*)::text AS rows FROM benchmark_ready',
            )
            .then(result => {
              if (result.rows[0]?.rows !== '0') {
                throw new Error(
                  'Benchmark clone was not isolated.',
                );
              }
            }),
      );
      return performance.now() - startedAt;
    } finally {
      await clone.dispose();
    }
  };
  try {
    return await sample(
      config.postgresql.warmups,
      config.postgresql.samples,
      measureClone,
    );
  } finally {
    await template.dispose();
  }
};

const connectionString =
  process.env.RULEREPLAY_TEST_DATABASE_URL;
if (requirePostgres && !connectionString) {
  throw new Error(
    '--require-postgres needs RULEREPLAY_TEST_DATABASE_URL.',
  );
}
const postgresDurations = connectionString
  ? await benchmarkPostgres(connectionString)
  : null;

const benchmarkMySql = async connectionString => {
  const {
    createDisposableMySqlDatabase,
    withMySqlClient,
  } = await import(
    '../packages/mysql/dist/index.js'
  );
  const measureReady = async () => {
    const startedAt = performance.now();
    const database =
      await createDisposableMySqlDatabase({
        connectionString,
        prefix: 'rulereplay_benchmark_mysql_',
      });
    try {
      await withMySqlClient(
        database.connectionString,
        async client => {
          await client.query(
            `CREATE TABLE benchmark_ready (
              id integer PRIMARY KEY
            ) ENGINE=InnoDB`,
          );
          const query = await client.query(
            `SELECT COUNT(*) AS row_count
               FROM benchmark_ready`,
          );
          if (
            Number(query.rows[0]?.row_count) !== 0
          ) {
            throw new Error(
              'Benchmark MySQL database was not isolated.',
            );
          }
        },
      );
      return performance.now() - startedAt;
    } finally {
      await database.dispose();
    }
  };
  return sample(
    config.mysql.warmups,
    config.mysql.samples,
    measureReady,
  );
};

const mySqlConnectionString =
  process.env.RULEREPLAY_TEST_MYSQL_URL;
if (requireMySql && !mySqlConnectionString) {
  throw new Error(
    '--require-mysql needs RULEREPLAY_TEST_MYSQL_URL.',
  );
}
const mySqlDurations = mySqlConnectionString
  ? await benchmarkMySql(mySqlConnectionString)
  : null;

const results = {
  pure: {
    runsPerSample: config.pure.runsPerSample,
    throughputPerSecond: summarize(pureThroughput),
  },
  cache: {
    runs: config.cache.runs,
    firstStatus: cacheFirst.status,
    secondStatus: cacheSecond.status,
    hitRate: cacheSecond.metrics.cache.hitRate,
    hitWallDurationMs: rounded(cacheWallDurationMs),
    executionsAfterFirst,
    executionsAfterSecond: cacheExecutions,
  },
  shrink: {
    finalCounterexample: 1,
    durationMs: summarize(shrinkDurations),
  },
  promotion: {
    laws: config.promotion.laws,
    tiers: 2,
    runsPerTier: config.promotion.runsPerTier,
    wallDurationMs: summarize(promotionDurations),
    aggregate: promotionMetrics,
  },
  postgresql: postgresDurations
    ? {
        readyDurationMs: summarize(
          postgresDurations,
        ),
      }
    : {
        skipped: true,
        reason:
          'RULEREPLAY_TEST_DATABASE_URL was not provided.',
      },
  mysql: mySqlDurations
    ? {
        readyDurationMs: summarize(
          mySqlDurations,
        ),
      }
    : {
        skipped: true,
        reason:
          'RULEREPLAY_TEST_MYSQL_URL was not provided.',
      },
};

const guardrails = [
  {
    name: 'pure median throughput',
    unit: 'cases/second',
    comparison: '>=',
    actual:
      results.pure.throughputPerSecond.median,
    limit:
      config.guardrails
        .pureMedianCasesPerSecond,
  },
  {
    name: 'known-success cache hit rate',
    unit: 'ratio',
    comparison: '>=',
    actual: results.cache.hitRate ?? 0,
    limit: config.guardrails.cacheHitRate,
  },
  {
    name: 'median shrink duration',
    unit: 'milliseconds',
    comparison: '<=',
    actual: results.shrink.durationMs.median,
    limit:
      config.guardrails.shrinkMedianDurationMs,
  },
  {
    name: 'median promotion wall duration',
    unit: 'milliseconds',
    comparison: '<=',
    actual:
      results.promotion.wallDurationMs.median,
    limit:
      config.guardrails
        .promotionMedianWallDurationMs,
  },
  {
    name: 'median PostgreSQL ready duration',
    unit: 'milliseconds',
    comparison: '<=',
    actual:
      postgresDurations === null
        ? null
        : results.postgresql.readyDurationMs
            .median,
    limit:
      config.guardrails
        .postgresMedianReadyDurationMs,
  },
  {
    name: 'median MySQL ready duration',
    unit: 'milliseconds',
    comparison: '<=',
    actual:
      mySqlDurations === null
        ? null
        : results.mysql.readyDurationMs.median,
    limit:
      config.guardrails
        .mysqlMedianReadyDurationMs,
  },
].map(guardrail => ({
  ...guardrail,
  passed:
    guardrail.actual === null
      ? null
      : guardrail.comparison === '>='
        ? guardrail.actual >= guardrail.limit
        : guardrail.actual <= guardrail.limit,
}));

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  seed: config.seed,
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    logicalCpus: availableParallelism(),
    cpuModel: cpus()[0]?.model ?? 'unknown',
    totalMemoryBytes: totalmem(),
  },
  results,
  guardrails,
};
const outputPath = join(
  root,
  '.local',
  'benchmark-latest.json',
);
await mkdir(dirname(outputPath), {
  recursive: true,
});
const temporaryPath = `${outputPath}.${randomUUID()}.tmp`;
try {
  await writeFile(
    temporaryPath,
    `${JSON.stringify(report, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  await rename(temporaryPath, outputPath);
} catch (error) {
  await rm(temporaryPath, {
    force: true,
  });
  throw error;
}

for (const guardrail of guardrails) {
  const actual =
    guardrail.actual === null
      ? 'skipped'
      : String(rounded(guardrail.actual));
  process.stdout.write(
    `${guardrail.passed === false ? 'FAIL' : guardrail.passed === true ? 'PASS' : 'SKIP'} ${guardrail.name}: ${actual} ${guardrail.unit} (${guardrail.comparison} ${guardrail.limit}).\n`,
  );
}
process.stdout.write(
  `Benchmark report: ${outputPath}\n`,
);

const failed = guardrails.filter(
  guardrail => guardrail.passed === false,
);
if (enforce && failed.length > 0) {
  throw new Error(
    `Benchmark guardrail failure:\n${failed
      .map(
        guardrail =>
          `- ${guardrail.name}: ${guardrail.actual} ${guardrail.comparison} ${guardrail.limit}`,
      )
      .join('\n')}`,
  );
}
