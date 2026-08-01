import {
  appendFile,
  chmod,
  copyFile,
  cp,
  mkdir,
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
  basename,
  dirname,
  join,
  resolve,
} from 'node:path';
import {
  parseArgs,
} from 'node:util';
import {
  fileURLToPath,
  pathToFileURL,
} from 'node:url';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const npm = process.platform === 'win32'
  ? 'npm.cmd'
  : 'npm';
const exactVersion =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const repositorySlug =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const supplementalPackageFiles = directory =>
  directory === 'protocol'
    ? ['conformance']
    : [];

const readJson = async path =>
  JSON.parse(await readFile(path, 'utf8'));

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
    child.on('error', rejectRun);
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

const internalDependencies = (
  manifest,
  packageNames,
) =>
  Object.entries({
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  })
    .filter(([name]) => packageNames.has(name))
    .sort(([left], [right]) =>
      left.localeCompare(right),
    );

const dependencyOrder = packages => {
  const names = new Set(
    packages.map(item => item.manifest.name),
  );
  const waiting = new Map(
    packages.map(item => [
      item.manifest.name,
      new Set(
        internalDependencies(item.manifest, names).map(
          ([name]) => name,
        ),
      ),
    ]),
  );
  const byName = new Map(
    packages.map(item => [item.manifest.name, item]),
  );
  const ordered = [];
  while (waiting.size > 0) {
    const ready = [...waiting.entries()]
      .filter(([, dependencies]) =>
        [...dependencies].every(
          dependency => !waiting.has(dependency),
        ),
      )
      .map(([name]) => name)
      .sort();
    if (ready.length === 0) {
      throw new Error(
        `Internal package dependency cycle: ${[
          ...waiting.keys(),
        ].join(', ')}.`,
      );
    }
    for (const name of ready) {
      ordered.push(byName.get(name));
      waiting.delete(name);
    }
  }
  return ordered;
};

const loadWorkspace = async () => {
  const packageRoot = join(root, 'packages');
  const directories = (
    await readdir(packageRoot, {
      withFileTypes: true,
    })
  )
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  const packages = await Promise.all(
    directories.map(async directory => {
      const path = join(packageRoot, directory);
      return {
        directory,
        path,
        manifest: await readJson(
          join(path, 'package.json'),
        ),
      };
    }),
  );
  const names = new Set(
    packages.map(item => item.manifest.name),
  );
  if (
    names.size !== packages.length ||
    packages.some(
      item =>
        item.manifest.name !==
        `@rulereplay/${item.directory}`,
    )
  ) {
    throw new Error(
      'Workspace package names must uniquely match their directories.',
    );
  }
  const versions = new Set(
    packages.map(item => item.manifest.version),
  );
  if (versions.size !== 1) {
    throw new Error(
      'All RuleReplay packages must share one fixed version.',
    );
  }
  const [version] = versions;
  if (
    typeof version !== 'string' ||
    !exactVersion.test(version)
  ) {
    throw new Error(
      `Invalid workspace package version ${String(version)}.`,
    );
  }

  for (const item of packages) {
    const { manifest } = item;
    if (manifest.private === true) {
      throw new Error(
        `${manifest.name} must be publishable.`,
      );
    }
    if (
      manifest.license !== 'MIT' ||
      manifest.publishConfig?.access !== 'public'
    ) {
      throw new Error(
        `${manifest.name} must publish publicly under MIT.`,
      );
    }
    if (
      manifest.type !== 'module' ||
      manifest.main !== './dist/index.js' ||
      manifest.types !== './dist/index.d.ts' ||
      manifest.exports?.['.']?.import !==
        './dist/index.js' ||
      manifest.exports?.['.']?.types !==
        './dist/index.d.ts'
    ) {
      throw new Error(
        `${manifest.name} has incomplete ESM export metadata.`,
      );
    }
    const expectedFiles = [
      'dist',
      '!dist/.tsbuildinfo',
      ...supplementalPackageFiles(item.directory),
    ].sort();
    if (
      !Array.isArray(manifest.files) ||
      manifest.files.some(file =>
        typeof file !== 'string'
      ) ||
      JSON.stringify([...manifest.files].sort()) !==
        JSON.stringify(expectedFiles)
    ) {
      throw new Error(
        `${manifest.name} has an unsafe package file allowlist.`,
      );
    }
    for (const required of [
      'LICENSE',
      'README.md',
      'dist/index.js',
      'dist/index.d.ts',
      ...(
        item.directory === 'protocol'
          ? [
              'conformance/v1/README.md',
              'conformance/v1/value-codec.json',
              'conformance/v1/messages.json',
              'conformance/v1/contracts.json',
            ]
          : []
      ),
    ]) {
      if (!(await exists(join(item.path, required)))) {
        throw new Error(
          `${manifest.name} is missing ${required}.`,
        );
      }
    }
    if (item.directory === 'cli') {
      const binary = join(
        item.path,
        manifest.bin?.rulereplay ?? '',
      );
      if (
        manifest.bin?.rulereplay !== './dist/bin.js' ||
        ((await stat(binary)).mode & 0o111) === 0
      ) {
        throw new Error(
          '@rulereplay/cli build output must be an executable dist/bin.js.',
        );
      }
    }
    for (const [
      dependency,
      range,
    ] of internalDependencies(manifest, names)) {
      if (range !== version) {
        throw new Error(
          `${manifest.name} must depend on ${dependency} at exact fixed version ${version}.`,
        );
      }
    }
  }

  const changesets = await readJson(
    join(root, '.changeset', 'config.json'),
  );
  const fixed = changesets.fixed?.[0];
  if (
    !Array.isArray(fixed) ||
    JSON.stringify([...fixed].sort()) !==
      JSON.stringify([...names].sort())
  ) {
    throw new Error(
      'Changesets fixed group must contain every RuleReplay package exactly once.',
    );
  }
  if (
    changesets.access !== 'public' ||
    changesets.baseBranch !== 'main'
  ) {
    throw new Error(
      'Changesets must target public packages from main.',
    );
  }

  return {
    version,
    packages,
    ordered: dependencyOrder(packages),
  };
};

const assertBuiltVersions = async workspace => {
  const nonce = `release-audit=${Date.now()}`;
  const core = await import(
    `${pathToFileURL(
      join(root, 'packages', 'core', 'dist', 'index.js'),
    ).href}?${nonce}`
  );
  const cli = await import(
    `${pathToFileURL(
      join(root, 'packages', 'cli', 'dist', 'index.js'),
    ).href}?${nonce}`
  );
  if (
    core.RULEREPLAY_VERSION !== workspace.version ||
    cli.CLI_VERSION !== workspace.version
  ) {
    throw new Error(
      'Built runtime versions do not match package manifests.',
    );
  }
};

const assertCleanRepository = async () => {
  if (!(await exists(join(root, '.git')))) return;
  const status = await run(
    'git',
    [
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
    ],
  );
  if (status.stdout.trim()) {
    throw new Error(
      `Release preparation requires a clean repository:\n${status.stdout}`,
    );
  }
};

const sourceCommit = async () => {
  if (!(await exists(join(root, '.git')))) return null;
  const result = await run(
    'git',
    ['rev-parse', 'HEAD'],
  );
  const commit = result.stdout.trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) {
    throw new Error('Git returned an invalid source commit.');
  }
  if (
    process.env.GITHUB_SHA &&
    process.env.GITHUB_SHA !== commit
  ) {
    throw new Error(
      'GITHUB_SHA does not match the checked-out source commit.',
    );
  }
  return commit;
};

const parsePackOutput = output => {
  const start = output.indexOf('[');
  const end = output.lastIndexOf(']');
  if (start < 0 || end < start) {
    throw new Error(
      `npm pack did not return JSON:\n${output}`,
    );
  }
  const packed = JSON.parse(
    output.slice(start, end + 1),
  )[0];
  if (
    !packed ||
    typeof packed.filename !== 'string' ||
    !Array.isArray(packed.files)
  ) {
    throw new Error('npm pack returned no package result.');
  }
  return packed;
};

const auditPack = (item, packed) => {
  if (
    packed.name !== item.manifest.name ||
    packed.version !== item.manifest.version
  ) {
    throw new Error(
      `${item.manifest.name} pack metadata drifted.`,
    );
  }
  const files = new Map(
    packed.files.map(file => [file.path, file]),
  );
  for (const required of [
    'LICENSE',
    'README.md',
    'package.json',
    'dist/index.js',
    'dist/index.d.ts',
    ...(
      item.directory === 'protocol'
        ? [
            'conformance/v1/README.md',
            'conformance/v1/value-codec.json',
            'conformance/v1/messages.json',
            'conformance/v1/contracts.json',
          ]
        : []
    ),
  ]) {
    if (!files.has(required)) {
      throw new Error(
        `${item.manifest.name} tarball is missing ${required}.`,
      );
    }
  }
  const forbidden = [...files.keys()].find(
    path =>
      path.endsWith('.tsbuildinfo') ||
      path.includes('node_modules/') ||
      path.startsWith('.env') ||
      path.startsWith('src/') ||
      path.startsWith('test/'),
  );
  if (forbidden) {
    throw new Error(
      `${item.manifest.name} tarball contains ${forbidden}.`,
    );
  }
  if (item.directory === 'cli') {
    const binary = files.get('dist/bin.js');
    if (!binary || (binary.mode & 0o111) === 0) {
      throw new Error(
        '@rulereplay/cli tarball binary is not executable.',
      );
    }
  }
};

const hashFile = async (path, algorithm, encoding) =>
  createHash(algorithm)
    .update(await readFile(path))
    .digest(encoding);

const releaseRepository = () => {
  const value =
    process.env.RULEREPLAY_RELEASE_REPOSITORY ??
    process.env.GITHUB_REPOSITORY ??
    null;
  if (value !== null && !repositorySlug.test(value)) {
    throw new Error(
      'Release repository must use the owner/repository form.',
    );
  }
  return value;
};

const copyPackInput = async (
  item,
  destination,
  repository,
) => {
  await mkdir(destination, {
    recursive: false,
  });
  await Promise.all(
    ['LICENSE', 'README.md'].map(file =>
      copyFile(
        join(item.path, file),
        join(destination, file),
      ),
    ),
  );
  await cp(
    join(item.path, 'dist'),
    join(destination, 'dist'),
    {
      recursive: true,
      filter: path => !path.endsWith('.tsbuildinfo'),
    },
  );
  for (const file of supplementalPackageFiles(
    item.directory,
  )) {
    await cp(
      join(item.path, file),
      join(destination, file),
      { recursive: true },
    );
  }
  const manifest = structuredClone(item.manifest);
  if (repository) {
    manifest.repository = {
      type: 'git',
      url: `git+https://github.com/${repository}.git`,
      directory: `packages/${item.directory}`,
    };
  }
  await writeFile(
    join(destination, 'package.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
};

const defaultReleaseDirectory = version =>
  join(
    root,
    '.local',
    'releases',
    `${version}-${Date.now()}`,
  );

const prepare = async (
  workspace,
  requestedDirectory,
) => {
  await assertCleanRepository();
  const directory = resolve(
    requestedDirectory ??
      defaultReleaseDirectory(workspace.version),
  );
  await mkdir(dirname(directory), {
    recursive: true,
  });
  await mkdir(directory, {
    recursive: false,
  });
  const staging = join(directory, '.staging');
  const tarballDirectory = join(
    directory,
    'tarballs',
  );
  await mkdir(staging);
  await mkdir(tarballDirectory);
  const repository = releaseRepository();
  const packageNames = new Set(
    workspace.packages.map(item => item.manifest.name),
  );
  const artifacts = [];
  try {
    for (const item of workspace.ordered) {
      const input = join(staging, item.directory);
      await copyPackInput(item, input, repository);
      const result = await run(
        npm,
        [
          'pack',
          input,
          '--json',
          '--pack-destination',
          tarballDirectory,
        ],
      );
      const packed = parsePackOutput(result.stdout);
      auditPack(item, packed);
      const filename = basename(packed.filename);
      if (filename !== packed.filename) {
        throw new Error(
          `${item.manifest.name} returned an unsafe tarball filename.`,
        );
      }
      const tarball = join(
        tarballDirectory,
        filename,
      );
      const sha256 = await hashFile(
        tarball,
        'sha256',
        'hex',
      );
      const sha512 = await hashFile(
        tarball,
        'sha512',
        'base64',
      );
      const integrity = `sha512-${sha512}`;
      if (
        packed.integrity &&
        packed.integrity !== integrity
      ) {
        throw new Error(
          `${item.manifest.name} integrity did not match its bytes.`,
        );
      }
      artifacts.push({
        order: artifacts.length + 1,
        name: item.manifest.name,
        version: item.manifest.version,
        filename,
        size: packed.size,
        unpackedSize: packed.unpackedSize,
        fileCount: packed.files.length,
        sha256,
        integrity,
        internalDependencies: Object.fromEntries(
          internalDependencies(
            item.manifest,
            packageNames,
          ),
        ),
      });
      await chmod(tarball, 0o644);
    }
  } catch (error) {
    process.stderr.write(
      `Incomplete release directory retained at ${directory}\n`,
    );
    throw error;
  } finally {
    await rm(staging, {
      recursive: true,
      force: true,
    });
  }

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    version: workspace.version,
    repository,
    sourceCommit: await sourceCommit(),
    build: {
      node: process.version,
      npm: (
        await run(npm, ['--version'])
      ).stdout.trim(),
      platform: process.platform,
      arch: process.arch,
    },
    packages: artifacts,
  };
  const manifestPath = join(
    directory,
    'release-manifest.json',
  );
  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await chmod(manifestPath, 0o644);

  if (process.env.GITHUB_OUTPUT) {
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `release-directory=${directory}\n`,
    );
  }
  process.stdout.write(
    `Release ${workspace.version}: prepared ${artifacts.length} packages in dependency order at ${directory}.\n`,
  );
  return directory;
};

const validateReleaseDirectory = async (
  workspace,
  directory,
) => {
  if (!directory) {
    throw new Error(
      'publish requires --directory <prepared-release>.',
    );
  }
  const resolvedDirectory = resolve(directory);
  const manifest = await readJson(
    join(resolvedDirectory, 'release-manifest.json'),
  );
  if (
    manifest.schemaVersion !== 1 ||
    manifest.version !== workspace.version ||
    !Array.isArray(manifest.packages)
  ) {
    throw new Error(
      'Prepared release manifest does not match the workspace.',
    );
  }
  const expectedNames = workspace.ordered.map(
    item => item.manifest.name,
  );
  const actualNames = manifest.packages.map(
    item => item.name,
  );
  if (
    JSON.stringify(actualNames) !==
    JSON.stringify(expectedNames)
  ) {
    throw new Error(
      'Prepared packages are not in dependency order.',
    );
  }
  for (const artifact of manifest.packages) {
    if (
      basename(artifact.filename) !== artifact.filename ||
      artifact.version !== workspace.version
    ) {
      throw new Error(
        `Unsafe release artifact for ${String(artifact.name)}.`,
      );
    }
    const tarball = join(
      resolvedDirectory,
      'tarballs',
      artifact.filename,
    );
    const sha256 = await hashFile(
      tarball,
      'sha256',
      'hex',
    );
    const integrity = `sha512-${await hashFile(
      tarball,
      'sha512',
      'base64',
    )}`;
    if (
      sha256 !== artifact.sha256 ||
      integrity !== artifact.integrity
    ) {
      throw new Error(
        `${artifact.name} release artifact was modified after preparation.`,
      );
    }
  }
  return {
    directory: resolvedDirectory,
    manifest,
  };
};

const registryState = async artifact => {
  const result = await run(
    npm,
    [
      'view',
      `${artifact.name}@${artifact.version}`,
      'version',
      '--json',
    ],
    { allowFailure: true },
  );
  if (result.code === 0) return 'published';
  if (
    result.stderr.includes('E404') ||
    result.stdout.includes('E404')
  ) {
    return 'unpublished';
  }
  throw new Error(
    `Could not inspect ${artifact.name}@${artifact.version}:\n${result.stdout}\n${result.stderr}`,
  );
};

const assertTrustedPublisher = manifest => {
  if (
    process.env.RULEREPLAY_PUBLISH !== '1' ||
    process.env.GITHUB_ACTIONS !== 'true'
  ) {
    throw new Error(
      'Actual publication is restricted to the authorized GitHub Actions release workflow.',
    );
  }
  if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
    throw new Error(
      'GitHub OIDC is unavailable; id-token: write is required.',
    );
  }
  if (
    !manifest.repository ||
    manifest.repository !==
      process.env.GITHUB_REPOSITORY
  ) {
    throw new Error(
      'Prepared repository metadata does not match GITHUB_REPOSITORY.',
    );
  }
  if (
    !manifest.sourceCommit ||
    manifest.sourceCommit !== process.env.GITHUB_SHA
  ) {
    throw new Error(
      'Prepared source commit does not match GITHUB_SHA.',
    );
  }
};

const publish = async (
  workspace,
  directory,
  options,
) => {
  const prepared = await validateReleaseDirectory(
    workspace,
    directory,
  );
  const tag = options.tag ?? 'latest';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tag)) {
    throw new Error(`Invalid npm distribution tag ${tag}.`);
  }
  if (!options.dryRun) {
    assertTrustedPublisher(prepared.manifest);
    const npmVersion = (
      await run(npm, ['--version'])
    ).stdout.trim();
    const [major, minor] = npmVersion
      .split('.')
      .map(Number);
    if (
      !Number.isInteger(major) ||
      major < 11 ||
      (major === 11 && (minor ?? 0) < 5)
    ) {
      throw new Error(
        `npm ${npmVersion} cannot use trusted publishing; npm 11.5.1 or newer is required.`,
      );
    }
    const states = await Promise.all(
      prepared.manifest.packages.map(registryState),
    );
    if (states.every(state => state === 'published')) {
      process.stdout.write(
        `Release ${workspace.version} is already published.\n`,
      );
      return;
    }
    if (states.some(state => state === 'published')) {
      throw new Error(
        'Registry contains a partial fixed-group release; refusing to publish additional packages.',
      );
    }
  }

  const published = [];
  for (const artifact of prepared.manifest.packages) {
    const tarball = join(
      prepared.directory,
      'tarballs',
      artifact.filename,
    );
    const args = [
      'publish',
      tarball,
      '--access',
      'public',
      '--tag',
      tag,
    ];
    if (options.dryRun) {
      args.push('--dry-run');
    } else {
      args.push('--provenance');
    }
    const result = await run(npm, args);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    published.push({
      name: artifact.name,
      version: artifact.version,
    });
  }
  await writeFile(
    join(prepared.directory, 'publish-result.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        completedAt: new Date().toISOString(),
        dryRun: options.dryRun,
        tag,
        packages: published,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(
    `${options.dryRun ? 'Dry-run validated' : 'Published'} ${published.length} packages in dependency order.\n`,
  );
};

const {
  values,
  positionals,
} = parseArgs({
  allowPositionals: true,
  strict: true,
  options: {
    directory: {
      type: 'string',
    },
    tag: {
      type: 'string',
    },
    'dry-run': {
      type: 'boolean',
      default: false,
    },
  },
});
const command = positionals[0] ?? 'audit';
if (positionals.length > 1) {
  throw new Error(
    `Unexpected release arguments: ${positionals.slice(1).join(' ')}`,
  );
}
const workspace = await loadWorkspace();
await assertBuiltVersions(workspace);

switch (command) {
  case 'audit':
    process.stdout.write(
      `Release audit: ${workspace.packages.length} packages at ${workspace.version}; order ${workspace.ordered
        .map(item => item.manifest.name)
        .join(' → ')}.\n`,
    );
    break;
  case 'prepare':
    await prepare(workspace, values.directory);
    break;
  case 'publish':
    await publish(workspace, values.directory, {
      dryRun: values['dry-run'],
      tag: values.tag,
    });
    break;
  case 'dry-run': {
    const directory = await prepare(
      workspace,
      values.directory,
    );
    await publish(workspace, directory, {
      dryRun: true,
      tag: values.tag,
    });
    break;
  }
  default:
    throw new Error(
      `Unknown release command ${command}. Expected audit, prepare, publish, or dry-run.`,
    );
}
