import {
  readFileSync,
} from 'node:fs';

const manifestUrl = new URL(
  '../package.json',
  import.meta.url,
);
const manifest = JSON.parse(
  readFileSync(manifestUrl, 'utf8'),
) as {
  version?: unknown;
};

if (
  typeof manifest.version !== 'string' ||
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(
    manifest.version,
  )
) {
  throw new Error(
    '@rulereplay/core package.json contains an invalid version.',
  );
}

export const RULEREPLAY_VERSION = manifest.version;
