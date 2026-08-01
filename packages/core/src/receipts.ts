import {
  chmod,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { formatAuthorityObservations } from './diff.js';
import { measureComplexity } from './complexity.js';
import {
  EVIDENCE_BUNDLE_FILE,
  createEvidenceBundleManifest,
  serializeEvidenceBundleManifest,
} from './evidence-bundle.js';
import {
  stableParse,
  stableStringify,
} from './hash.js';
import { splitPath } from './path.js';
import {
  CURRENT_RECEIPT_VERSION,
  migrateReceipt,
} from './receipt-schema.js';
import { redact } from './redaction.js';
import { RULEREPLAY_VERSION } from './version.js';
import type {
  EnvironmentMetadata,
  FindingEvidence,
  Receipt,
  UnknownRecord,
} from './types.js';

export type ReceiptInput = Omit<
  Receipt,
  | 'id'
  | 'replay'
  | 'createdAt'
  | 'receiptVersion'
  | 'evidence'
> & {
  readonly evidence?: FindingEvidence;
};

export interface ReceiptStoreOptions {
  directory: string;
  redact?: readonly string[];
}

const receiptNumber = (name: string): number | undefined => {
  const match =
    /^\.?RULEREPLAY-(\d+)(?:\.(?:lock|[a-f0-9-]+\.tmp))?$/.exec(
      name,
    );
  return match ? Number(match[1]) : undefined;
};

interface FindingAllocation {
  readonly id: string;
  readonly finalDirectory: string;
  readonly stagingDirectory: string;
  readonly reservationDirectory: string;
}

const pathExists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'
    ) {
      return false;
    }
    throw error;
  }
};

const releasePrivatePath = async (path: string): Promise<void> => {
  await rm(path, { recursive: true, force: true }).catch(() => {
    // Cleanup is best-effort. Private dot-directories are never findings.
  });
};

const allocateFindingDirectory = async (
  directory: string,
): Promise<FindingAllocation> => {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const names = await readdir(directory).catch(() => []);
  let candidate = names.reduce(
    (current, name) =>
      Math.max(current, receiptNumber(name) ?? 0),
    0,
  ) + 1;
  for (;;) {
    const id = `RULEREPLAY-${String(candidate).padStart(4, '0')}`;
    const finalDirectory = join(directory, id);
    const reservationDirectory = join(directory, `.${id}.lock`);
    try {
      await mkdir(reservationDirectory, {
        recursive: false,
        mode: 0o700,
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'EEXIST'
      ) {
        candidate += 1;
        continue;
      }
      throw error;
    }

    try {
      if (await pathExists(finalDirectory)) {
        await releasePrivatePath(reservationDirectory);
        candidate += 1;
        continue;
      }
      const stagingDirectory = join(
        directory,
        `.${id}.${randomUUID()}.tmp`,
      );
      await mkdir(stagingDirectory, {
        recursive: false,
        mode: 0o700,
      });
      return {
        id,
        finalDirectory,
        stagingDirectory,
        reservationDirectory,
      };
    } catch (error) {
      await releasePrivatePath(reservationDirectory);
      throw error;
    }
  }
};

const bulletWorld = (world: unknown): string => {
  if (!world || typeof world !== 'object') {
    return `- ${String(world)}`;
  }
  const entries = Object.entries(world as Record<string, unknown>);
  if (entries.length === 0) return '- Empty generated world';
  return entries
    .slice(0, 20)
    .map(([key, value]) => {
      const rendered = stableStringify(value);
      const compact =
        rendered.length > 240
          ? `${rendered.slice(0, 237)}...`
          : rendered;
      return `- ${key}: ${compact}`;
    })
    .join('\n');
};

const receiptRedactionPatterns = (
  patterns: readonly string[],
): readonly string[] => [
  ...new Set(
    patterns.flatMap(pattern => {
      const parts = splitPath(pattern);
      if (parts[0]?.toLowerCase() !== 'world') {
        return [pattern];
      }
      const suffix = parts.slice(1).join('.');
      return suffix.length > 0
        ? [
            pattern,
            `shrink.**.${pattern}`,
            `**.${suffix}`,
          ]
        : [pattern, `shrink.**.${pattern}`];
    }),
  ),
];

export const redactReceiptValue = <T>(
  value: T,
  patterns: readonly string[],
): T =>
  redact(
    value,
    receiptRedactionPatterns(patterns),
  );

export const renderFindingMarkdown = (
  receipt: Receipt,
): string => {
  const observations =
    receipt.observations &&
    typeof receipt.observations === 'object' &&
    !Array.isArray(receipt.observations)
      ? formatAuthorityObservations(
          receipt.observations as Record<string, unknown>,
        )
      : stableStringify(receipt.observations, 2);
  return `# ${receipt.id}

## Law

${receipt.description ?? receipt.lawId}

- Law ID: \`${receipt.lawId}\`
- Kind: ${receipt.lawKind}
- Tier: ${receipt.tier}

## Minimal world

${bulletWorld(receipt.world)}

## Observations

\`\`\`text
${observations}
\`\`\`

## Failure

\`\`\`text
${receipt.error.message}
\`\`\`

## Reproduction

- Seed: \`${receipt.seed}\`
- Path: \`${receipt.path}\`
- Shrinks: ${receipt.shrinkCount}
- Shrink provenance: ${receipt.shrink.complete ? 'complete' : 'legacy summary only'} (${receipt.shrink.source})
- Shrink duration: ${receipt.shrink.durationMs === null ? 'not recorded' : `${receipt.shrink.durationMs.toFixed(2)} ms`}
- Replay: \`${receipt.replay}\`
`;
};

export const defaultEnvironment = (
  additions: UnknownRecord = {},
): EnvironmentMetadata => ({
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  ruleReplayVersion: RULEREPLAY_VERSION,
  ...additions,
});

const defaultFindingEvidence = (
  input: ReceiptInput,
): FindingEvidence => ({
  sourceLocations: [],
  stateTransitions: [],
  shrink: {
    attempted: null,
    accepted: input.shrinkCount,
    rejectedDifferentFailure: null,
    attempts: [],
    originalComplexity: measureComplexity(
      input.shrink.initial?.world ?? input.world,
      {
        actionCount: input.history.length,
        eventCount: input.history.length,
        transformationCount:
          input.transformations?.length ?? 0,
      },
    ),
    minimalComplexity: measureComplexity(input.world, {
      actionCount: input.history.length,
      eventCount: input.history.length,
      transformationCount:
        input.transformations?.length ?? 0,
    }),
  },
  execution: {
    requestedRuns: null,
    executedCases: null,
    successfulCases: null,
    caseIndex: null,
    tiers: [
      {
        tier: input.tier,
        status: 'failed',
        authoritative: false,
        detail:
          'This receipt was written directly without structured tier-promotion evidence.',
      },
    ],
  },
  artifacts: [],
  comparison: {
    normalisedPaths: [],
    omittedPaths: [],
  },
  display: {
    worldFields: [],
  },
});

export class ReceiptStore {
  readonly directory: string;
  readonly patterns: readonly string[];

  constructor(options: ReceiptStoreOptions) {
    this.directory = resolve(options.directory);
    this.patterns = options.redact ?? [];
  }

  async write(input: ReceiptInput): Promise<{
    receipt: Receipt;
    directory: string;
  }> {
    const allocated = await allocateFindingDirectory(
      this.directory,
    );
    const { id } = allocated;
    const {
      finalDirectory,
      stagingDirectory,
      reservationDirectory,
    } = allocated;
    try {
      const receipt = migrateReceipt(
        redactReceiptValue<Receipt>(
          {
            ...input,
            evidence:
              input.evidence ??
              defaultFindingEvidence(input),
            receiptVersion: CURRENT_RECEIPT_VERSION,
            id,
            replay: `npx rulereplay replay ${id}`,
            createdAt: new Date().toISOString(),
          },
          this.patterns,
        ),
      );
      const sourceFiles: Array<[string, string]> = [
        ['finding.md', renderFindingMarkdown(receipt)],
        ['receipt.json', stableStringify(receipt, 2)],
        ['world.json', stableStringify(receipt.world, 2)],
        [
          'observations.json',
          stableStringify(receipt.observations, 2),
        ],
        ['history.json', stableStringify(receipt.history, 2)],
        [
          'replay.sh',
          `#!/usr/bin/env sh\nset -eu\nnpx rulereplay replay ${id}\n`,
        ],
      ];
      const files: Array<[string, string]> =
        sourceFiles.map(([name, body]) => [
          name,
          `${body}\n`,
        ]);
      const evidenceFiles = Object.fromEntries(
        files.filter(([name]) =>
          [
            'receipt.json',
            'world.json',
            'observations.json',
            'history.json',
          ].includes(name),
        ),
      );
      const manifest = createEvidenceBundleManifest(
        receipt,
        evidenceFiles,
      );
      files.push([
        EVIDENCE_BUNDLE_FILE,
        serializeEvidenceBundleManifest(manifest),
      ]);
      await Promise.all(
        files.map(([name, body]) =>
          writeFile(join(stagingDirectory, name), body, {
            encoding: 'utf8',
            mode: name === 'replay.sh' ? 0o700 : 0o600,
          }),
        ),
      );
      await chmod(join(stagingDirectory, 'replay.sh'), 0o700);

      // Validate the durable source of replay before making the bundle visible.
      parseReceipt(
        await readFile(join(stagingDirectory, 'receipt.json'), 'utf8'),
      );
      await rename(stagingDirectory, finalDirectory);
      return { receipt, directory: finalDirectory };
    } catch (error) {
      await releasePrivatePath(stagingDirectory);
      throw error;
    } finally {
      await releasePrivatePath(reservationDirectory);
    }
  }

  async read(idOrPath: string): Promise<Receipt> {
    const safeId = basename(idOrPath);
    const path = idOrPath.endsWith('.json')
      ? resolve(idOrPath)
      : join(this.directory, safeId, 'receipt.json');
    return parseReceipt(await readFile(path, 'utf8'));
  }
}

const parseReceipt = (body: string): Receipt => {
  const legacyCandidate = JSON.parse(body) as unknown;
  const version =
    legacyCandidate !== null &&
    typeof legacyCandidate === 'object' &&
    !Array.isArray(legacyCandidate)
      ? (legacyCandidate as { receiptVersion?: unknown })
          .receiptVersion
      : undefined;
  return migrateReceipt(
    version === CURRENT_RECEIPT_VERSION || version === 3
      ? stableParse(body)
      : legacyCandidate,
  );
};

export const readReceipt = async (
  path: string,
): Promise<Receipt> =>
  parseReceipt(await readFile(path, 'utf8'));
