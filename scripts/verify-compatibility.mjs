import {
  appendFile,
  readFile,
} from 'node:fs/promises';
import {
  join,
  resolve,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const readJson = async path =>
  JSON.parse(await readFile(path, 'utf8'));
const contract = await readJson(
  join(root, 'config', 'compatibility.json'),
);

const fail = message => {
  throw new Error(`Invalid compatibility contract: ${message}`);
};
const requireString = (value, label) => {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${label} must be a non-empty string.`);
  }
};
const requireUniqueStrings = (value, label) => {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some(item => typeof item !== 'string')
  ) {
    fail(`${label} must be a non-empty string array.`);
  }
  if (new Set(value).size !== value.length) {
    fail(`${label} must not contain duplicates.`);
  }
};
const requireExactVersions = (value, label) => {
  requireUniqueStrings(value, label);
  for (const version of value) {
    if (
      !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(
        version,
      )
    ) {
      fail(`${label} contains non-exact version ${version}.`);
    }
  }
};

if (contract.schemaVersion !== 1) {
  fail('schemaVersion must be 1.');
}
requireString(contract.node?.range, 'node.range');
requireUniqueStrings(contract.node?.tested, 'node.tested');
requireString(contract.php?.range, 'php.range');
requireUniqueStrings(contract.php?.tested, 'php.tested');
for (const version of contract.php.tested) {
  if (!/^\d+\.\d+$/.test(version)) {
    fail(
      `php.tested contains invalid minor version ${version}.`,
    );
  }
}
for (const adapter of [
  'typescript',
  'vitest',
  'xstate',
  'playwright',
  'mysql2',
]) {
  requireString(
    contract.adapters?.[adapter]?.range,
    `adapters.${adapter}.range`,
  );
  requireExactVersions(
    contract.adapters?.[adapter]?.tested,
    `adapters.${adapter}.tested`,
  );
}
if (
  !/^\d+\.\d+\.\d+$/.test(
    contract.adapters.typescript.agentParser,
  )
) {
  fail(
    'adapters.typescript.agentParser must be an exact version.',
  );
}
requireString(
  contract.postgresql?.range,
  'postgresql.range',
);
requireUniqueStrings(
  contract.postgresql?.tested,
  'postgresql.tested',
);
requireString(contract.mysql?.range, 'mysql.range');
requireUniqueStrings(
  contract.mysql?.tested,
  'mysql.tested',
);

if (
  !Array.isArray(contract.consumerStacks) ||
  contract.consumerStacks.length === 0
) {
  fail('consumerStacks must be a non-empty array.');
}
const stackNames = new Set();
for (const stack of contract.consumerStacks) {
  requireString(stack.name, 'consumerStacks[].name');
  if (stackNames.has(stack.name)) {
    fail(`consumer stack ${stack.name} is duplicated.`);
  }
  stackNames.add(stack.name);
  if (!contract.node.tested.includes(stack.node)) {
    fail(
      `${stack.name} uses unlisted Node version ${String(stack.node)}.`,
    );
  }
  for (const adapter of [
    'typescript',
    'vitest',
    'xstate',
    'playwright',
  ]) {
    if (
      !contract.adapters[adapter].tested.includes(
        stack[adapter],
      )
    ) {
      fail(
        `${stack.name} uses unlisted ${adapter} version ${String(stack[adapter])}.`,
      );
    }
  }
}

const packageExpectations = {
  agent: [
    'dependencies',
    'typescript',
    contract.adapters.typescript.agentParser,
  ],
  playwright: [
    'peerDependencies',
    'playwright',
    contract.adapters.playwright.range,
  ],
  mysql: [
    'dependencies',
    'mysql2',
    contract.adapters.mysql2.range,
  ],
  vitest: [
    'peerDependencies',
    'vitest',
    contract.adapters.vitest.range,
  ],
  xstate: [
    'dependencies',
    'xstate',
    contract.adapters.xstate.range,
  ],
};
const packageNames = [
  'agent',
  'cli',
  'core',
  'mysql',
  'next',
  'php',
  'playwright',
  'postgres',
  'protocol',
  'view-model',
  'viewer',
  'vitest',
  'xstate',
];
for (const name of packageNames) {
  const manifest = await readJson(
    join(root, 'packages', name, 'package.json'),
  );
  if (manifest.engines?.node !== contract.node.range) {
    fail(
      `@rulereplay/${name} engines.node must equal ${contract.node.range}.`,
    );
  }
  const expectation = packageExpectations[name];
  if (!expectation) continue;
  const [group, dependency, expected] = expectation;
  if (manifest[group]?.[dependency] !== expected) {
    fail(
      `@rulereplay/${name} ${group}.${dependency} must equal ${expected}.`,
    );
  }
}

const composerManifest = await readJson(
  join(root, 'bindings', 'php', 'composer.json'),
);
if (
  composerManifest.require?.php !== contract.php.range
) {
  fail(
    `rulereplay/rulereplay require.php must equal ${contract.php.range}.`,
  );
}

if (process.argv.includes('--github-output')) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    fail(
      'GITHUB_OUTPUT is required with --github-output.',
    );
  }
  await appendFile(
    outputPath,
    [
      `consumer-matrix=${JSON.stringify({
        include: contract.consumerStacks,
      })}`,
      `postgres-matrix=${JSON.stringify({
        postgresql: contract.postgresql.tested,
      })}`,
      `mysql-matrix=${JSON.stringify({
        mysql: contract.mysql.tested,
      })}`,
      `php-matrix=${JSON.stringify({
        php: contract.php.tested,
      })}`,
      '',
    ].join('\n'),
  );
}

process.stdout.write(
  `Compatibility contract: ${contract.consumerStacks.length} consumer stacks, PHP ${contract.php.range}, PostgreSQL ${contract.postgresql.range}, and MySQL ${contract.mysql.range} validated.\n`,
);
