import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  createHash,
} from 'node:crypto';
import {
  tmpdir,
} from 'node:os';
import {
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import {
  fileURLToPath,
  pathToFileURL,
} from 'node:url';
import {
  spawn,
} from 'node:child_process';
import {
  performance,
} from 'node:perf_hooks';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const packageRoot = join(root, 'packages');
const fixtureRoot = join(
  root,
  'fixtures',
  'consumers',
);
const packageDirectories = (
  await readdir(packageRoot, {
    withFileTypes: true,
  })
)
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort();
const availableFixtureNames = (
  await readdir(fixtureRoot, {
    withFileTypes: true,
  })
)
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort();
const requestedFixtures = process.env
  .RULEREPLAY_CONSUMER_FIXTURES;
const fixtureNames = requestedFixtures
  ? [
      ...new Set(
        requestedFixtures
          .split(',')
          .map(name => name.trim())
          .filter(Boolean),
      ),
    ]
  : availableFixtureNames;
if (fixtureNames.length === 0) {
  throw new Error(
    'RULEREPLAY_CONSUMER_FIXTURES selected no fixtures.',
  );
}
const unknownFixtures = fixtureNames.filter(
  name => !availableFixtureNames.includes(name),
);
if (unknownFixtures.length > 0) {
  throw new Error(
    `Unknown consumer fixture(s): ${unknownFixtures.join(', ')}.`,
  );
}
const versionOverrideDefinitions = [
  [
    'typescript',
    'RULEREPLAY_CONSUMER_TYPESCRIPT_VERSION',
  ],
  ['vitest', 'RULEREPLAY_CONSUMER_VITEST_VERSION'],
  ['xstate', 'RULEREPLAY_CONSUMER_XSTATE_VERSION'],
  [
    'playwright',
    'RULEREPLAY_CONSUMER_PLAYWRIGHT_VERSION',
  ],
];
const versionOverrides = new Map(
  versionOverrideDefinitions.flatMap(
    ([packageName, environmentName]) => {
      const version = process.env[environmentName];
      if (!version) return [];
      if (
        !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(
          version,
        )
      ) {
        throw new Error(
          `${environmentName} must be an exact semantic version.`,
        );
      }
      return [[packageName, version]];
    },
  ),
);
const npm = process.platform === 'win32'
  ? 'npm.cmd'
  : 'npm';

const run = (
  command,
  args,
  options = {},
) =>
  new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? root,
      env: {
        ...process.env,
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
        ...options.env,
      },
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.on('error', rejectRun);
    child.on('close', code => {
      if (code === 0) {
        resolveRun({ stdout, stderr });
        return;
      }
      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed with exit ${String(code)}.\n${stdout}\n${stderr}`,
        ),
      );
    });
  });

const parsePackOutput = output => {
  const start = output.indexOf('[');
  const end = output.lastIndexOf(']');
  if (start < 0 || end < start) {
    throw new Error(
      `npm pack did not return JSON:\n${output}`,
    );
  }
  const parsed = JSON.parse(
    output.slice(start, end + 1),
  );
  const packed = parsed[0];
  if (!packed || typeof packed.filename !== 'string') {
    throw new Error('npm pack returned no package result.');
  }
  return packed;
};

const sha256File = async path =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

const auditPack = (shortName, packed) => {
  const files = new Set(
    packed.files.map(file => file.path),
  );
  for (const required of [
    'LICENSE',
    'README.md',
    'package.json',
    'dist/index.js',
    'dist/index.d.ts',
  ]) {
    if (!files.has(required)) {
      throw new Error(
        `@rulereplay/${shortName} tarball is missing ${required}.`,
      );
    }
  }
  const forbidden = [...files].find(
    path =>
      path.endsWith('.tsbuildinfo') ||
      path.includes('node_modules/') ||
      path.startsWith('.env') ||
      path.startsWith('test/') ||
      path.startsWith('src/'),
  );
  if (forbidden) {
    throw new Error(
      `@rulereplay/${shortName} tarball contains forbidden file ${forbidden}.`,
    );
  }
  if (shortName === 'cli') {
    const binary = packed.files.find(
      file => file.path === 'dist/bin.js',
    );
    if (!binary || (binary.mode & 0o111) === 0) {
      throw new Error(
        '@rulereplay/cli tarball binary is not executable.',
      );
    }
  }
};

const temporaryRoot = await mkdtemp(
  join(tmpdir(), 'rulereplay-consumers-'),
);
const tarballDirectory = join(
  temporaryRoot,
  'tarballs',
);
await mkdir(tarballDirectory, {
  recursive: true,
});

let succeeded = false;
try {
  const tarballs = new Map();
  const packedPackages = [];
  for (const shortName of packageDirectories) {
    const packageDirectory = join(
      packageRoot,
      shortName,
    );
    const { stdout } = await run(
      npm,
      [
        'pack',
        packageDirectory,
        '--json',
        '--pack-destination',
        tarballDirectory,
      ],
    );
    const packed = parsePackOutput(stdout);
    auditPack(shortName, packed);
    const tarball = join(
      tarballDirectory,
      packed.filename,
    );
    tarballs.set(shortName.toUpperCase(), tarball);
    packedPackages.push({
      name: packed.name,
      version: packed.version,
      filename: packed.filename,
      size: packed.size,
      unpackedSize: packed.unpackedSize,
      sha256: await sha256File(tarball),
    });
  }

  const verifyConsumer = async name => {
    const startedAt = performance.now();
    const source = join(fixtureRoot, name);
    const destination = join(
      temporaryRoot,
      'consumers',
      name,
    );
    await cp(source, destination, {
      recursive: true,
      errorOnExist: true,
    });
    const packagePath = join(
      destination,
      'package.json',
    );
    let packageSource = await readFile(
      packagePath,
      'utf8',
    );
    packageSource = packageSource.replace(
      /__RULEREPLAY_([A-Z-]+)__/g,
      (token, shortName) => {
        const tarball = tarballs.get(shortName);
        if (!tarball) {
          throw new Error(
            `${name} references unknown tarball placeholder ${token}.`,
          );
        }
        return pathToFileURL(tarball).href;
      },
    );
    if (packageSource.includes('__RULEREPLAY_')) {
      throw new Error(
        `${name} contains an unresolved RuleReplay tarball placeholder.`,
      );
    }
    const manifest = JSON.parse(packageSource);
    for (const dependencies of [
      manifest.dependencies,
      manifest.devDependencies,
    ]) {
      if (!dependencies) continue;
      for (const [
        packageName,
        version,
      ] of versionOverrides) {
        if (packageName in dependencies) {
          dependencies[packageName] = version;
        }
      }
    }
    packageSource = `${JSON.stringify(
      manifest,
      null,
      2,
    )}\n`;
    await writeFile(packagePath, packageSource);
    await run(
      npm,
      [
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
      ],
      { cwd: destination },
    );

    const canonicalDestination = await realpath(
      destination,
    );
    const ruleReplayDependencies = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    }).filter(dependency =>
      dependency.startsWith('@rulereplay/'),
    );
    for (const dependency of ruleReplayDependencies) {
      const installedPath = join(
        destination,
        'node_modules',
        ...dependency.split('/'),
      );
      const installed = JSON.parse(
        await readFile(
          join(installedPath, 'package.json'),
          'utf8',
        ),
      );
      if (installed.name !== dependency) {
        throw new Error(
          `${name} resolved ${dependency} as ${String(installed.name)}.`,
        );
      }
      const canonical = await realpath(installedPath);
      const relativeInstalled = relative(
        canonicalDestination,
        canonical,
      );
      if (
        relativeInstalled === '..' ||
        relativeInstalled.startsWith(
          `..${process.platform === 'win32' ? '\\' : '/'}`,
        ) ||
        isAbsolute(relativeInstalled)
      ) {
        throw new Error(
          `${name} resolved ${dependency} outside its isolated consumer.`,
        );
      }
    }

    await run(npm, ['run', 'build'], {
      cwd: destination,
    });
    await run(npm, ['test'], {
      cwd: destination,
    });
    const ecosystemVersions = {};
    for (const packageName of versionOverrides.keys()) {
      if (
        !manifest.dependencies?.[packageName] &&
        !manifest.devDependencies?.[packageName]
      ) {
        continue;
      }
      const installedManifest = JSON.parse(
        await readFile(
          join(
            destination,
            'node_modules',
            packageName,
            'package.json',
          ),
          'utf8',
        ),
      );
      ecosystemVersions[packageName] =
        installedManifest.version;
    }
    return {
      name,
      ruleReplayPackages: ruleReplayDependencies.sort(),
      ecosystemVersions,
      durationMs: performance.now() - startedAt,
    };
  };

  const consumers = [];
  let cursor = 0;
  const workers = Array.from(
    {
      length: Math.min(2, fixtureNames.length),
    },
    async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        const name = fixtureNames[index];
        if (!name) return;
        consumers[index] = await verifyConsumer(name);
      }
    },
  );
  await Promise.all(workers);

  const outputDirectory = join(root, '.local');
  await mkdir(outputDirectory, {
    recursive: true,
  });
  const summary = {
    version: 1,
    generatedAt: new Date().toISOString(),
    node: process.version,
    requestedVersions: Object.fromEntries(
      versionOverrides,
    ),
    packages: packedPackages,
    consumers,
  };
  await writeFile(
    join(
      outputDirectory,
      'consumer-verification.json',
    ),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  process.stdout.write(
    `External consumers: ${consumers.length} passed against ${packedPackages.length} packed packages.\n`,
  );
  succeeded = true;
} catch (error) {
  process.stderr.write(
    `External consumer worktree retained at ${temporaryRoot}\n`,
  );
  throw error;
} finally {
  if (
    succeeded &&
    process.env.RULEREPLAY_KEEP_CONSUMERS !== '1'
  ) {
    await rm(temporaryRoot, {
      recursive: true,
      force: true,
    });
  }
}
