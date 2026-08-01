import {
  chmod,
  readFile,
  stat,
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
const binary = join(
  root,
  'packages',
  'cli',
  'dist',
  'bin.js',
);
const source = await readFile(binary, 'utf8');
if (!source.startsWith('#!/usr/bin/env node\n')) {
  throw new Error(
    '@rulereplay/cli build output is missing its Node.js shebang.',
  );
}
await chmod(binary, 0o755);
const mode = (await stat(binary)).mode;
if ((mode & 0o111) === 0) {
  throw new Error(
    '@rulereplay/cli build output is not executable.',
  );
}
