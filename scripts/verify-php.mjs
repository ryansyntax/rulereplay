import {
  chmod,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  tmpdir,
} from 'node:os';
import {
  spawn,
} from 'node:child_process';
import {
  join,
  resolve,
  sep,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);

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
          `Unable to run ${command}. Install PHP 8.2–8.5 and Composer 2 before running the complete RuleReplay verification.`,
          { cause: error },
        ),
      );
    });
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

const phpFiles = [];
const collectPhp = async directory => {
  const entries = await readdir(directory, {
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (entry.name === 'vendor') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectPhp(path);
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.php') &&
      !path.endsWith(
        join('config', 'reference.php'),
      ) &&
      !path.includes(
        `${join('bootstrap', 'cache')}${sep}`,
      )
    ) {
      phpFiles.push(path);
    }
  }
};

await collectPhp(join(root, 'bindings', 'php'));
await collectPhp(
  join(root, 'examples', 'php-url-shortener'),
);
await collectPhp(
  join(root, 'examples', 'laravel-url-shortener'),
);
await collectPhp(
  join(root, 'examples', 'symfony-url-shortener'),
);
phpFiles.sort();

for (const file of phpFiles) {
  await run('php', ['-l', file]);
}

await run(
  'composer',
  [
    'validate',
    join(root, 'bindings', 'php', 'composer.json'),
    '--strict',
  ],
);
const exampleDirectories = [
  'php-url-shortener',
  'laravel-url-shortener',
  'symfony-url-shortener',
].map(name => join(root, 'examples', name));
for (const directory of exampleDirectories) {
  await run(
    'composer',
    [
      'validate',
      join(directory, 'composer.json'),
      '--strict',
      '--no-check-publish',
    ],
  );
}

const phpSdk = join(root, 'bindings', 'php');
await run(
  'composer',
  [
    `--working-dir=${phpSdk}`,
    'install',
    '--no-interaction',
    '--no-progress',
    '--no-scripts',
    '--no-plugins',
  ],
);
for (const directory of exampleDirectories.slice(1)) {
  await run(
    'composer',
    [
      `--working-dir=${directory}`,
      'install',
      '--no-interaction',
      '--no-progress',
      '--no-scripts',
      '--no-plugins',
    ],
  );
}
await run(
  'composer',
  [
    `--working-dir=${phpSdk}`,
    'quality',
  ],
);
for (const directory of exampleDirectories) {
  await run(
    process.execPath,
    [
      join(root, 'packages', 'cli', 'dist', 'bin.js'),
      'run',
      '--runs',
      '3',
      '--seed',
      '20260728',
    ],
    { cwd: directory },
  );
  await run(
    process.execPath,
    [
      join(root, 'packages', 'cli', 'dist', 'bin.js'),
      'verify',
    ],
    { cwd: directory },
  );
}

const composerConsumer = await mkdtemp(
  join(tmpdir(), 'rulereplay-php-consumer-'),
);
const cli = process.platform === 'win32'
  ? join(root, 'node_modules', '.bin', 'rulereplay.cmd')
  : join(root, 'packages', 'cli', 'dist', 'bin.js');
if (process.platform !== 'win32') {
  await chmod(cli, 0o755);
}
try {
  await writeFile(
    join(composerConsumer, 'composer.json'),
    `${JSON.stringify(
      {
        name: 'rulereplay/isolated-php-consumer',
        private: true,
        repositories: [
          {
            type: 'path',
            url: join(root, 'bindings', 'php'),
            options: {
              symlink: false,
              versions: {
                'rulereplay/rulereplay': '0.1.0',
              },
            },
          },
        ],
        'require-dev': {
          'rulereplay/rulereplay': '0.1.0',
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  await writeFile(
    join(composerConsumer, 'rulereplay.php'),
    `<?php

declare(strict_types=1);

use RuleReplay\\Project;

return new Project(
    name: 'isolated-composer-consumer',
    laws: [],
);
`,
    'utf8',
  );
  await run(
    'composer',
    [
      'install',
      '--no-interaction',
      '--no-progress',
      '--no-scripts',
      '--no-plugins',
    ],
    { cwd: composerConsumer },
  );
  await run(
    'php',
    [
      join(
        composerConsumer,
        'vendor',
        'bin',
        'rulereplay-worker',
      ),
      '--project',
      join(composerConsumer, 'rulereplay.php'),
    ],
    { cwd: composerConsumer },
  );
  await run(
    'php',
    [
      join(
        composerConsumer,
        'vendor',
        'bin',
        'rulereplay',
      ),
      'version',
    ],
    {
      cwd: composerConsumer,
      env: {
        RULEREPLAY_CLI: cli,
      },
    },
  );
} finally {
  await rm(composerConsumer, {
    recursive: true,
    force: true,
  });
}

process.stdout.write(
  `PHP verification: ${String(phpFiles.length)} files linted, 4 Composer manifests validated, strict analysis/formatting/PHPUnit gates, isolated Composer install, and framework-independent/Laravel/Symfony suites passed.\n`,
);
