import {
  readdir,
} from 'node:fs/promises';
import {
  join,
  resolve,
} from 'node:path';
import {
  REPLAY_SUCCESS_FILE,
  ReceiptStore,
  readReplaySuccess,
  replaySuccessMatches,
} from '@rulereplay/core';

const FINDING_ID = /^RULEREPLAY-\d{4,}$/;

export interface FindingReplayVerification {
  readonly ok: boolean;
  readonly findings: number;
  readonly successful: readonly string[];
  readonly unreplayed: readonly string[];
  readonly errors: readonly string[];
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isMissing = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT',
  );

/**
 * Audits monotonic replay-success evidence for every finding in a receipt
 * directory. A marker only counts when it matches the current receipt hash.
 */
export const verifyFindingReplays = async (
  receiptsDirectory: string,
): Promise<FindingReplayVerification> => {
  const directory = resolve(receiptsDirectory);
  let entries;
  try {
    entries = await readdir(directory, {
      withFileTypes: true,
    });
  } catch (error) {
    if (isMissing(error)) {
      return {
        ok: true,
        findings: 0,
        successful: [],
        unreplayed: [],
        errors: [],
      };
    }
    return {
      ok: false,
      findings: 0,
      successful: [],
      unreplayed: [],
      errors: [
        `Could not inspect finding directory "${directory}": ${errorMessage(error)}`,
      ],
    };
  }

  const findingIds = entries
    .filter(
      entry =>
        entry.isDirectory() &&
        FINDING_ID.test(entry.name),
    )
    .map(entry => entry.name)
    .sort();
  const successful: string[] = [];
  const unreplayed: string[] = [];
  const errors: string[] = [];
  const store = new ReceiptStore({ directory });

  for (const findingId of findingIds) {
    let receipt;
    try {
      receipt = await store.read(findingId);
      if (receipt.id !== findingId) {
        throw new Error(
          `receipt id "${receipt.id}" does not match its directory`,
        );
      }
    } catch (error) {
      unreplayed.push(findingId);
      errors.push(
        `Finding "${findingId}" has an invalid receipt: ${errorMessage(error)}`,
      );
      continue;
    }

    const evidencePath = join(
      directory,
      findingId,
      REPLAY_SUCCESS_FILE,
    );
    try {
      const evidence = await readReplaySuccess(
        evidencePath,
      );
      if (!replaySuccessMatches(receipt, evidence)) {
        unreplayed.push(findingId);
        errors.push(
          `Finding "${findingId}" has stale or mismatched replay-success evidence.`,
        );
        continue;
      }
      successful.push(findingId);
    } catch (error) {
      unreplayed.push(findingId);
      if (!isMissing(error)) {
        errors.push(
          `Finding "${findingId}" has invalid replay-success evidence: ${errorMessage(error)}`,
        );
      }
    }
  }

  return {
    ok: unreplayed.length === 0 && errors.length === 0,
    findings: findingIds.length,
    successful: Object.freeze(successful),
    unreplayed: Object.freeze(unreplayed),
    errors: Object.freeze(errors),
  };
};
