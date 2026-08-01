import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { RuleReplayConfigurationError } from './errors.js';
import {
  contentHash,
  stableStringify,
} from './hash.js';
import type { Receipt } from './types.js';

export const EVIDENCE_BUNDLE_VERSION = 1 as const;
export const EVIDENCE_BUNDLE_FILE =
  'evidence-manifest.json';
const FINDING_ID = /^RULEREPLAY-\d{4,}$/;
const SHA_256 = /^[a-f0-9]{64}$/;
const SAFE_EVIDENCE_FILE =
  /^(?:receipt|world|observations|history)\.json$/;

export interface EvidenceBundleFile {
  readonly name: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface EvidenceBundleManifest {
  readonly version: 1;
  readonly findingId: string;
  readonly receiptFingerprint: string;
  readonly files: readonly EvidenceBundleFile[];
}

export interface EvidenceBundleVerification {
  readonly matches: boolean;
  readonly receiptMatches: boolean;
  readonly files: readonly (EvidenceBundleFile & {
    readonly status: 'matched' | 'missing' | 'modified';
  })[];
}

const digest = (
  value: string | Uint8Array,
): string =>
  createHash('sha256').update(value).digest('hex');

const invalid = (message: string): never => {
  throw new RuleReplayConfigurationError(
    `Invalid RuleReplay evidence manifest: ${message}.`,
  );
};

const parseManifest = (
  value: unknown,
): EvidenceBundleManifest => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return invalid('root must be an object');
  }
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).find(
    key =>
      ![
        'version',
        'findingId',
        'receiptFingerprint',
        'files',
      ].includes(key),
  );
  if (unknown) invalid(`unexpected field "${unknown}"`);
  if (record.version !== EVIDENCE_BUNDLE_VERSION) {
    throw new RuleReplayConfigurationError(
      `Unsupported RuleReplay evidence manifest version: ${String(
        record.version,
      )}.`,
    );
  }
  const findingId =
    typeof record.findingId === 'string' &&
    FINDING_ID.test(record.findingId)
      ? record.findingId
      : invalid('findingId is malformed');
  const receiptFingerprint =
    typeof record.receiptFingerprint === 'string' &&
    SHA_256.test(record.receiptFingerprint)
      ? record.receiptFingerprint
      : invalid(
          'receiptFingerprint must be a SHA-256 value',
        );
  const filesValue = record.files;
  const candidates = Array.isArray(filesValue)
    ? filesValue
    : invalid('files must be an array');
  const files = candidates.map((candidate, index) => {
    if (
      candidate === null ||
      typeof candidate !== 'object' ||
      Array.isArray(candidate)
    ) {
      return invalid(`files[${index}] must be an object`);
    }
    const file = candidate as Record<string, unknown>;
    if (
      Object.keys(file).some(
        key =>
          key !== 'name' &&
          key !== 'sha256' &&
          key !== 'bytes',
      )
    ) {
      invalid(`files[${index}] contains unexpected fields`);
    }
    const name =
      typeof file.name === 'string' &&
      SAFE_EVIDENCE_FILE.test(file.name) &&
      basename(file.name) === file.name
        ? file.name
        : invalid(
            `files[${index}].name is not a supported sidecar`,
          );
    const sha256 =
      typeof file.sha256 === 'string' &&
      SHA_256.test(file.sha256)
        ? file.sha256
        : invalid(
            `files[${index}].sha256 must be a SHA-256 value`,
          );
    const bytes =
      typeof file.bytes === 'number' &&
      Number.isSafeInteger(file.bytes) &&
      file.bytes >= 0
        ? file.bytes
        : invalid(
            `files[${index}].bytes must be a non-negative safe integer`,
          );
    return {
      name,
      sha256,
      bytes,
    };
  });
  const names = files.map(file => file.name);
  if (new Set(names).size !== names.length) {
    invalid('files contains duplicate names');
  }
  return Object.freeze({
    version: EVIDENCE_BUNDLE_VERSION,
    findingId,
    receiptFingerprint,
    files: Object.freeze(files),
  });
};

export const createEvidenceBundleManifest = (
  receipt: Receipt,
  files: Readonly<Record<string, string>>,
): EvidenceBundleManifest =>
  parseManifest({
    version: EVIDENCE_BUNDLE_VERSION,
    findingId: receipt.id,
    receiptFingerprint: contentHash(receipt),
    files: Object.entries(files)
      .filter(([name]) => SAFE_EVIDENCE_FILE.test(name))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, body]) => ({
        name,
        sha256: digest(body),
        bytes: Buffer.byteLength(body, 'utf8'),
      })),
  });

export const readEvidenceBundleManifest = async (
  path: string,
): Promise<EvidenceBundleManifest> => {
  const resolved = resolve(path);
  let value: unknown;
  try {
    value = JSON.parse(
      await readFile(resolved, 'utf8'),
    ) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid RuleReplay evidence manifest JSON at "${resolved}".`,
      { cause: error },
    );
  }
  return parseManifest(value);
};

export const evidenceBundleMatches = (
  receipt: Receipt,
  manifest: EvidenceBundleManifest,
): boolean =>
  manifest.findingId === receipt.id &&
  manifest.receiptFingerprint === contentHash(receipt);

export const verifyEvidenceBundle = async (options: {
  readonly directory: string;
  readonly receipt: Receipt;
  readonly manifest: EvidenceBundleManifest;
}): Promise<EvidenceBundleVerification> => {
  const directory = resolve(options.directory);
  const files = await Promise.all(
    options.manifest.files.map(async expected => {
      try {
        const body = await readFile(
          join(directory, expected.name),
        );
        const matched =
          body.byteLength === expected.bytes &&
          digest(body) === expected.sha256;
        return {
          ...expected,
          status: matched
            ? ('matched' as const)
            : ('modified' as const),
        };
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          return {
            ...expected,
            status: 'missing' as const,
          };
        }
        throw error;
      }
    }),
  );
  const receiptMatches = evidenceBundleMatches(
    options.receipt,
    options.manifest,
  );
  return Object.freeze({
    matches:
      receiptMatches &&
      files.every(file => file.status === 'matched'),
    receiptMatches,
    files: Object.freeze(files),
  });
};

export const serializeEvidenceBundleManifest = (
  manifest: EvidenceBundleManifest,
): string => `${stableStringify(manifest, 2)}\n`;
