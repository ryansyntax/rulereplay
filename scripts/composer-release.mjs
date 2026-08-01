import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import {
  createHash,
} from 'node:crypto';
import {
  spawn,
} from 'node:child_process';
import {
  tmpdir,
} from 'node:os';
import {
  basename,
  dirname,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import {
  parseArgs,
} from 'node:util';
import {
  fileURLToPath,
} from 'node:url';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const packageRoot = join(root, 'bindings', 'php');
const packageName = 'rulereplay/rulereplay';
const exactVersion =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const repositorySlug =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const publishEntries = [
  '.gitattributes',
  '.php-cs-fixer.dist.php',
  'LICENSE',
  'README.md',
  'bin',
  'composer.json',
  'composer.lock',
  'phpstan.neon.dist',
  'phpunit.xml.dist',
  'src',
  'tests',
];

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
    child.on('error', error => {
      rejectRun(
        new Error(
          `Unable to run ${command}.`,
          { cause: error },
        ),
      );
    });
    child.on('close', code => {
      const result = {
        code: code ?? 1,
        stdout,
        stderr,
      };
      if (code === 0 || options.allowFailure) {
        resolveRun(result);
        return;
      }
      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed with exit ${String(code)}.\n${stdout}\n${stderr}`,
        ),
      );
    });
  });

const exists = async path =>
  stat(path)
    .then(() => true)
    .catch(error => {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return false;
      }
      throw error;
    });

const readJson = async path =>
  JSON.parse(await readFile(path, 'utf8'));

const version = async () => {
  const manifest = await readJson(
    join(root, 'packages', 'core', 'package.json'),
  );
  if (
    typeof manifest.version !== 'string' ||
    !exactVersion.test(manifest.version)
  ) {
    throw new Error(
      '@rulereplay/core must declare an exact release version.',
    );
  }
  return manifest.version;
};

const filesUnder = async directory => {
  const files = [];
  const visit = async path => {
    const entries = await readdir(path, {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const entryPath = join(path, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(
          `Composer release input cannot contain symlink ${relative(directory, entryPath)}.`,
        );
      }
      if (entry.isDirectory()) {
        await visit(entryPath);
      } else if (entry.isFile()) {
        files.push(entryPath);
      } else {
        throw new Error(
          `Composer release input contains unsupported entry ${relative(directory, entryPath)}.`,
        );
      }
    }
  };
  await visit(directory);
  return files.sort();
};

const sha256 = async path =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

const normalizedRelative = (directory, path) =>
  relative(directory, path).split(sep).join('/');

const packageFiles = async directory => {
  const files = await filesUnder(directory);
  return Promise.all(
    files.map(async path => ({
      path: normalizedRelative(directory, path),
      bytes: (await stat(path)).size,
      sha256: await sha256(path),
      executable:
        ((await stat(path)).mode & 0o111) !== 0,
    })),
  );
};

const treeDigest = files =>
  createHash('sha256')
    .update(
      files
        .map(
          file =>
            `${file.sha256} ${String(file.bytes)} ${file.executable ? 'x' : '-'} ${file.path}`,
        )
        .join('\n'),
    )
    .digest('hex');

const validatePackageSource = async directory => {
  const manifest = await readJson(
    join(directory, 'composer.json'),
  );
  if (manifest.name !== packageName) {
    throw new Error(
      `Composer release must contain ${packageName}.`,
    );
  }
  if ('version' in manifest) {
    throw new Error(
      'Composer package versions must be derived from VCS tags.',
    );
  }
  if (
    manifest.type !== 'library' ||
    manifest.license !== 'MIT' ||
    manifest.autoload?.['psr-4']?.['RuleReplay\\'] !==
      'src/'
  ) {
    throw new Error(
      'Composer package metadata is incomplete.',
    );
  }
  if (
    !Array.isArray(manifest.bin) ||
    JSON.stringify([...manifest.bin].sort()) !==
      JSON.stringify([
        'bin/rulereplay',
        'bin/rulereplay-worker',
      ])
  ) {
    throw new Error(
      'Composer package must publish both RuleReplay binaries.',
    );
  }

  await run(
    'composer',
    [
      `--working-dir=${directory}`,
      'validate',
      '--strict',
      '--no-check-lock',
    ],
  );

  for (const path of await filesUnder(
    join(directory, 'src'),
  )) {
    if (path.endsWith('.php')) {
      await run('php', ['-l', path]);
    }
  }
  for (const binary of manifest.bin) {
    const path = join(directory, binary);
    if (((await stat(path)).mode & 0o111) === 0) {
      throw new Error(
        `${binary} must be executable in Composer releases.`,
      );
    }
  }
};

const copyPackageSource = async destination => {
  await mkdir(destination, {
    recursive: false,
  });
  for (const entry of publishEntries) {
    const source = join(packageRoot, entry);
    if (!(await exists(source))) {
      throw new Error(
        `Composer package is missing ${entry}.`,
      );
    }
    await cp(source, join(destination, entry), {
      recursive: true,
      preserveTimestamps: true,
    });
  }
  await chmod(join(destination, 'bin', 'rulereplay'), 0o755);
  await chmod(
    join(destination, 'bin', 'rulereplay-worker'),
    0o755,
  );
};

const isolatedInstall = async (
  source,
  releaseVersion,
) => {
  const consumer = await mkdtemp(
    join(tmpdir(), 'rulereplay-composer-release-'),
  );
  try {
    await writeFile(
      join(consumer, 'composer.json'),
      `${JSON.stringify(
        {
          name: 'rulereplay/composer-release-consumer',
          private: true,
          repositories: [
            {
              type: 'path',
              url: source,
              options: {
                symlink: false,
                versions: {
                  [packageName]: releaseVersion,
                },
              },
            },
          ],
          require: {
            [packageName]: releaseVersion,
          },
          config: {
            'allow-plugins': false,
            'sort-packages': true,
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    await writeFile(
      join(consumer, 'rulereplay.php'),
      `<?php

declare(strict_types=1);

use RuleReplay\\Project;

return new Project(
    name: 'composer-release-consumer',
    laws: [],
);
`,
      'utf8',
    );
    await run(
      'composer',
      [
        'install',
        '--no-dev',
        '--no-interaction',
        '--no-progress',
        '--no-scripts',
        '--no-plugins',
      ],
      { cwd: consumer },
    );
    await run(
      'php',
      [
        join(
          consumer,
          'vendor',
          'bin',
          'rulereplay-worker',
        ),
        '--project',
        join(consumer, 'rulereplay.php'),
      ],
      { cwd: consumer },
    );
  } finally {
    await rm(consumer, {
      recursive: true,
      force: true,
    });
  }
};

const defaultReleaseDirectory = releaseVersion =>
  join(
    root,
    '.local',
    'composer-releases',
    `${releaseVersion}-${Date.now()}`,
  );

const prepare = async requestedDirectory => {
  const releaseVersion = await version();
  const directory = resolve(
    requestedDirectory ??
      defaultReleaseDirectory(releaseVersion),
  );
  await mkdir(dirname(directory), {
    recursive: true,
  });
  await mkdir(directory, {
    recursive: false,
  });
  const source = join(directory, 'source');
  const artifacts = join(directory, 'artifacts');
  await copyPackageSource(source);
  await mkdir(artifacts);
  try {
    await validatePackageSource(source);
    await isolatedInstall(source, releaseVersion);
    const archiveName =
      `rulereplay-php-rulereplay-${releaseVersion}`;
    await run(
      'composer',
      [
        `--working-dir=${source}`,
        'archive',
        '--format=zip',
        `--dir=${artifacts}`,
        `--file=${archiveName}`,
      ],
      {
        env: {
          COMPOSER_ROOT_VERSION: releaseVersion,
        },
      },
    );
    const archive = join(
      artifacts,
      `${archiveName}.zip`,
    );
    if (!(await exists(archive))) {
      throw new Error(
        'Composer did not create the expected release archive.',
      );
    }
    const files = await packageFiles(source);
    const manifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      package: packageName,
      version: releaseVersion,
      tag: `v${releaseVersion}`,
      source: {
        fileCount: files.length,
        sha256: treeDigest(files),
        files,
      },
      archive: {
        filename: basename(archive),
        bytes: (await stat(archive)).size,
        sha256: await sha256(archive),
      },
      build: {
        node: process.version,
        php: (
          await run('php', ['-r', 'echo PHP_VERSION;'])
        ).stdout,
        composer: (
          await run('composer', ['--version', '--no-ansi'])
        ).stdout.trim(),
        platform: process.platform,
        arch: process.arch,
      },
    };
    await writeFile(
      join(directory, 'composer-release.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
    process.stdout.write(
      `Composer release ${releaseVersion}: ${String(files.length)} files validated, archived, hashed, and installed in isolation at ${directory}.\n`,
    );
    return directory;
  } catch (error) {
    process.stderr.write(
      `Incomplete Composer release retained at ${directory}\n`,
    );
    throw error;
  }
};

const validatePrepared = async requestedDirectory => {
  if (!requestedDirectory) {
    throw new Error(
      'A prepared Composer release directory is required.',
    );
  }
  const directory = resolve(requestedDirectory);
  const manifest = await readJson(
    join(directory, 'composer-release.json'),
  );
  const releaseVersion = await version();
  if (
    manifest.schemaVersion !== 1 ||
    manifest.package !== packageName ||
    manifest.version !== releaseVersion ||
    manifest.tag !== `v${releaseVersion}`
  ) {
    throw new Error(
      'Prepared Composer release does not match the workspace version.',
    );
  }
  const source = join(directory, 'source');
  await validatePackageSource(source);
  const files = await packageFiles(source);
  if (
    JSON.stringify(files) !==
      JSON.stringify(manifest.source.files) ||
    treeDigest(files) !== manifest.source.sha256
  ) {
    throw new Error(
      'Prepared Composer source changed after validation.',
    );
  }
  const archive = join(
    directory,
    'artifacts',
    manifest.archive.filename,
  );
  if (
    basename(manifest.archive.filename) !==
      manifest.archive.filename ||
    (await stat(archive)).size !==
      manifest.archive.bytes ||
    (await sha256(archive)) !== manifest.archive.sha256
  ) {
    throw new Error(
      'Prepared Composer archive changed after validation.',
    );
  }
  return {
    directory,
    manifest,
    source,
  };
};

const repositoryFromEnvironment = () => {
  const value =
    process.env.RULEREPLAY_PHP_RELEASE_REPOSITORY ?? '';
  if (!repositorySlug.test(value)) {
    throw new Error(
      'RULEREPLAY_PHP_RELEASE_REPOSITORY must use owner/repository form.',
    );
  }
  return value;
};

const assertPublishGuard = () => {
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RULEREPLAY_COMPOSER_PUBLISH !== '1'
  ) {
    throw new Error(
      'Composer publication is restricted to the authorized GitHub Actions release workflow.',
    );
  }
};

const assertSplitCheckout = async (
  repositoryDirectory,
  repository,
) => {
  if (!(await exists(join(repositoryDirectory, '.git')))) {
    throw new Error(
      'Composer split repository must be a Git checkout.',
    );
  }
  const status = await run(
    'git',
    [
      '-C',
      repositoryDirectory,
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
    ],
  );
  if (status.stdout.trim()) {
    throw new Error(
      'Composer split repository must be clean before synchronization.',
    );
  }
  const remote = (
    await run(
      'git',
      [
        '-C',
        repositoryDirectory,
        'remote',
        'get-url',
        'origin',
      ],
    )
  ).stdout.trim();
  const accepted = new Set([
    `https://github.com/${repository}`,
    `https://github.com/${repository}.git`,
    `git@github.com:${repository}.git`,
  ]);
  if (!accepted.has(remote)) {
    throw new Error(
      'Composer split checkout origin does not match RULEREPLAY_PHP_RELEASE_REPOSITORY.',
    );
  }
};

const synchronizeSource = async (
  source,
  repositoryDirectory,
) => {
  for (const entry of await readdir(
    repositoryDirectory,
    { withFileTypes: true },
  )) {
    if (entry.name === '.git') continue;
    await rm(join(repositoryDirectory, entry.name), {
      recursive: entry.isDirectory(),
      force: true,
    });
  }
  for (const entry of await readdir(source)) {
    await cp(
      join(source, entry),
      join(repositoryDirectory, entry),
      {
        recursive: true,
        preserveTimestamps: true,
      },
    );
  }
};

const notifyPackagist = async repository => {
  const username =
    process.env.PACKAGIST_USERNAME ?? '';
  const token =
    process.env.PACKAGIST_API_TOKEN ?? '';
  if (!username && !token) {
    process.stdout.write(
      'Packagist notification skipped; the repository webhook remains authoritative.\n',
    );
    return;
  }
  if (!username || !token) {
    throw new Error(
      'PACKAGIST_USERNAME and PACKAGIST_API_TOKEN must be configured together.',
    );
  }
  const response = await fetch(
    'https://packagist.org/api/update-package',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${username}:${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'rulereplay-composer-release',
      },
      body: JSON.stringify({
        repository: `https://github.com/${repository}`,
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Packagist update failed with HTTP ${String(response.status)}.`,
    );
  }
  const result = await response.json();
  if (result?.status !== 'success') {
    throw new Error(
      'Packagist did not accept the package update.',
    );
  }
  process.stdout.write(
    'Packagist accepted the Composer package update.\n',
  );
};

const publish = async (
  requestedDirectory,
  requestedRepositoryDirectory,
) => {
  assertPublishGuard();
  const repository = repositoryFromEnvironment();
  const prepared = await validatePrepared(
    requestedDirectory,
  );
  if (!requestedRepositoryDirectory) {
    throw new Error(
      '--repository-directory is required for publication.',
    );
  }
  const repositoryDirectory = resolve(
    requestedRepositoryDirectory,
  );
  await assertSplitCheckout(
    repositoryDirectory,
    repository,
  );

  const tag = prepared.manifest.tag;
  const existingTag = (
    await run(
      'git',
      [
        '-C',
        repositoryDirectory,
        'tag',
        '--list',
        tag,
      ],
    )
  ).stdout.trim();
  if (existingTag) {
    throw new Error(
      `Composer tag ${tag} already exists; releases are immutable.`,
    );
  }

  await synchronizeSource(
    prepared.source,
    repositoryDirectory,
  );
  await run('git', [
    '-C',
    repositoryDirectory,
    'add',
    '--all',
  ]);
  const diff = await run(
    'git',
    [
      '-C',
      repositoryDirectory,
      'diff',
      '--cached',
      '--quiet',
    ],
    { allowFailure: true },
  );
  if (diff.code > 1) {
    throw new Error(
      'Unable to inspect the staged Composer release.',
    );
  }
  await run('git', [
    '-C',
    repositoryDirectory,
    'config',
    'user.name',
    'rulereplay-release[bot]',
  ]);
  await run('git', [
    '-C',
    repositoryDirectory,
    'config',
    'user.email',
    'rulereplay-release[bot]@users.noreply.github.com',
  ]);
  if (diff.code === 1) {
    await run('git', [
      '-C',
      repositoryDirectory,
      'commit',
      '-m',
      `release: ${tag}`,
    ]);
  }
  await run('git', [
    '-C',
    repositoryDirectory,
    'tag',
    '--annotate',
    tag,
    '--message',
    `${packageName} ${prepared.manifest.version}`,
  ]);
  await run('git', [
    '-C',
    repositoryDirectory,
    'push',
    'origin',
    'HEAD:main',
    tag,
  ]);
  await notifyPackagist(repository);
  process.stdout.write(
    `Composer release ${tag} synchronized to ${repository}.\n`,
  );
};

const audit = async () => {
  const directory = await mkdtemp(
    join(tmpdir(), 'rulereplay-composer-audit-'),
  );
  await rm(directory, {
    recursive: true,
    force: true,
  });
  try {
    await prepare(directory);
    await validatePrepared(directory);
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
  process.stdout.write(
    'Composer release audit passed.\n',
  );
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    directory: {
      type: 'string',
    },
    'repository-directory': {
      type: 'string',
    },
  },
});
const [command = 'audit'] = positionals;

if (command === 'audit') {
  await audit();
} else if (command === 'prepare') {
  await prepare(values.directory);
} else if (command === 'publish') {
  await publish(
    values.directory,
    values['repository-directory'],
  );
} else {
  throw new Error(
    `Unknown Composer release command ${command}.`,
  );
}
