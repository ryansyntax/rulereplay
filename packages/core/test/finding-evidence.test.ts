import {
  mkdtemp,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import {
  EVIDENCE_BUNDLE_FILE,
  RuleReplayAssertionError,
  ReceiptStore,
  agree,
  clearRegistry,
  collection,
  generatedWorld,
  invariant,
  parity,
  race,
  raceSchedule,
  readEvidenceBundleManifest,
  readReplayResult,
  replayLaw,
  runLaw,
  runLaws,
  verifyEvidenceBundle,
  writeReplayResult,
} from '@rulereplay/core';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

describe('finding investigation evidence', () => {
  it('assigns one durable run identity across a multi-law invocation', async () => {
    const laws = [
      invariant({
        id: 'runs.first-contradiction',
        given: true,
        run: value => value,
        must: () => {
          throw new Error('first contradiction');
        },
      }),
      invariant({
        id: 'runs.second-contradiction',
        given: true,
        run: value => value,
        must: () => {
          throw new Error('second contradiction');
        },
      }),
    ];

    const results = await runLaws(laws, {
      runs: 1,
      cache: false,
      receipts: false,
      concurrency: 2,
    });
    const runIds = results.map(
      result =>
        result.finding?.receipt.evidence.execution
          .runId,
    );

    expect(runIds[0]).toMatch(
      /^run-[a-f0-9]{24}$/,
    );
    expect(runIds[1]).toBe(runIds[0]);
  });

  it('records product labels and domain-neutral complexity from generated worlds', async () => {
    const law = invariant({
      id: 'documents.selection-must-be-empty',
      given: generatedWorld({
        documents: collection(fc.string(), {
          count: 2,
          display: {
            singular: 'document',
            plural: 'documents',
          },
        }),
      }),
      run: world => world,
      must: () => {
        throw new Error('documents remained selected');
      },
    });

    const result = await runLaw(law, {
      seed: 7,
      runs: 1,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    const evidence = result.finding!.receipt.evidence;
    expect(evidence.display.worldFields).toEqual([
      {
        path: 'documents',
        singular: 'document',
        plural: 'documents',
      },
    ]);
    expect(
      evidence.shrink.minimalComplexity?.domain,
    ).toEqual({ documents: 2 });
  });

  it('records author-declared normalised and omitted parity paths without inferring them', async () => {
    const law = parity({
      id: 'totals.comparison-scope-is-visible',
      given: { totalCents: 100 },
      authorities: {
        cart: () => ({
          totalCents: 100,
          requestId: 'cart-request',
        }),
        checkout: () => ({
          totalCents: 101,
          requestId: 'checkout-request',
        }),
      },
      comparison: {
        normalisedPaths: ['currency'],
        omittedPaths: ['requestId'],
      },
      must: agree(),
    });
    const result = await runLaw(law, {
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(
      result.finding?.receipt.evidence.comparison,
    ).toEqual({
      normalisedPaths: ['currency'],
      omittedPaths: ['requestId'],
    });
  });

  it('retains the original structured failure identity while shrinking', async () => {
    const law = invariant({
      id: 'shrinking.failure-identity-stays-same',
      given: fc.integer({ min: 1, max: 100 }),
      run: value => value,
      must: ({ result }) => {
        if (result <= 10) {
          throw new RuleReplayAssertionError(
            'different small-number failure',
            { path: 'small-number' },
          );
        }
        throw new Error('original large-number failure');
      },
    });

    const result = await runLaw(law, {
      seed: 1,
      runs: 1,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.world).toBe(11);
    expect(
      result.finding?.receipt.evidence.shrink
        .rejectedDifferentFailure,
    ).toBeGreaterThan(0);
    expect(
      result.finding?.receipt.evidence.shrink.attempts,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: 'different-failure',
        }),
        expect.objectContaining({
          outcome: 'accepted',
        }),
      ]),
    );
    expect(
      result.finding?.receipt.evidence.failureIdentity,
    ).toEqual({
      lawId: law.id,
      relation: 'custom',
      classification: 'Error',
      paths: ['observations'],
    });
  });

  it('records checkpoint labels, source locations, and explicit state transitions', async () => {
    const law = race({
      id: 'shares.checkpoint-evidence-is-visible',
      source: 'src/laws/shares.ts:72:9',
      given: {
        status: 'active',
      },
      schedule: raceSchedule([
        { contender: 0, checkpoint: 'after-read' },
        { contender: 1, checkpoint: 'after-read' },
      ]),
      contenders: {
        count: 2,
        async act(world, { contender, checkpoint }) {
          await checkpoint('after-read', {
            id: `read-${String(contender)}`,
            display: {
              actor:
                contender === 0
                  ? 'Download route'
                  : 'Revocation route',
              label: 'Read share state',
              meaningful: true,
            },
            source: {
              file: 'src/routes/share.ts',
              line: 41 + contender,
              column: 5,
              symbol: 'loadShare',
            },
            state: {
              before: { status: 'unknown' },
              after: { status: world.status },
              changedPaths: ['status'],
            },
          });
          return { contender };
        },
      },
      observe: world => world,
      must: () => {
        throw new Error('checkpoint contradiction');
      },
    });

    const result = await runLaw(law, {
      seed: 9,
      cache: false,
      receipts: false,
    });
    const receipt = result.finding!.receipt;

    expect(receipt.evidence.sourceLocations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          eventId: 'read-0',
          file: 'src/routes/share.ts',
          line: 41,
        }),
        {
          eventId: 'verdict',
          file: 'src/laws/shares.ts',
          line: 72,
          column: 9,
        },
      ]),
    );
    expect(receipt.evidence.stateTransitions).toEqual(
      expect.arrayContaining([
        {
          eventId: 'read-0',
          before: { status: 'unknown' },
          after: { status: 'active' },
          changedPaths: ['status'],
        },
      ]),
    );
    expect(
      receipt.history.find(
        entry => entry.id === 'read-0',
      ),
    ).toEqual(
      expect.objectContaining({
        actor: 'Download route',
        label: 'Read share state',
        meaningful: true,
      }),
    );
  });

  it('verifies every sidecar byte and reports tampering', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-manifest-'),
    );
    const store = new ReceiptStore({
      directory: join(root, 'findings'),
    });
    const law = invariant({
      id: 'evidence.sidecars-stay-bound',
      given: { total: 2 },
      run: world => world,
      must: () => {
        throw new Error('bound failure');
      },
    });
    const result = await runLaw(law, {
      receipts: store,
      cache: false,
    });
    const finding = result.finding!;
    const manifest = await readEvidenceBundleManifest(
      join(finding.directory!, EVIDENCE_BUNDLE_FILE),
    );
    expect(
      await verifyEvidenceBundle({
        directory: finding.directory!,
        receipt: finding.receipt,
        manifest,
      }),
    ).toEqual(
      expect.objectContaining({
        matches: true,
        receiptMatches: true,
      }),
    );

    await writeFile(
      join(finding.directory!, 'history.json'),
      '[{}]\n',
      'utf8',
    );
    const modified = await verifyEvidenceBundle({
      directory: finding.directory!,
      receipt: finding.receipt,
      manifest,
    });
    expect(modified.matches).toBe(false);
    expect(
      modified.files.find(
        file => file.name === 'history.json',
      )?.status,
    ).toBe('modified');
  });

  it('classifies reproduced, repaired, and different replay outcomes against the receipt hash', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-replay-result-'),
    );
    const store = new ReceiptStore({
      directory: join(root, 'findings'),
    });
    const originalLaw = invariant({
      id: 'repairs.original-proof-is-bound',
      given: { value: 1, secret: 'retain-me' },
      run: world => world,
      must: () => {
        throw new Error('original contradiction');
      },
    });
    const original = await runLaw(originalLaw, {
      receipts: store,
      cache: false,
    });
    const finding = original.finding!;

    const reproduced = await replayLaw(
      originalLaw,
      finding.receipt,
      {
        receipts: false,
        cache: false,
      },
    );
    const reproducedWrite = await writeReplayResult({
      findingDirectory: finding.directory!,
      receipt: finding.receipt,
      result: reproduced,
      ruleReplayVersion: '0.1.0',
      redact: ['observed.observations.secret'],
    });
    expect(reproducedWrite.evidence.outcome).toBe(
      'reproduced',
    );
    expect(
      (
        reproducedWrite.evidence.observed
          .observations as {
          secret: string;
        }
      ).secret,
    ).toBe('[REDACTED]');

    clearRegistry();
    const repairedLaw = invariant({
      id: originalLaw.id,
      given: { value: 999, secret: 'different' },
      run: world => world,
      must: () => undefined,
    });
    const repaired = await replayLaw(
      repairedLaw,
      finding.receipt,
      {
        receipts: false,
        cache: false,
      },
    );
    expect(
      (
        await writeReplayResult({
          findingDirectory: finding.directory!,
          receipt: finding.receipt,
          result: repaired,
          ruleReplayVersion: '0.1.0',
        })
      ).evidence.outcome,
    ).toBe('passed-after-repair');

    clearRegistry();
    const differentLaw = invariant({
      id: originalLaw.id,
      given: { value: 999, secret: 'different' },
      run: world => world,
      must: () => {
        throw new RuleReplayAssertionError(
          'different contradiction',
          { path: 'different.path' },
        );
      },
    });
    const different = await replayLaw(
      differentLaw,
      finding.receipt,
      {
        receipts: false,
        cache: false,
      },
    );
    const differentWrite = await writeReplayResult({
      findingDirectory: finding.directory!,
      receipt: finding.receipt,
      result: different,
      ruleReplayVersion: '0.1.0',
    });
    expect(differentWrite.evidence.outcome).toBe(
      'failed-differently',
    );
    expect(
      (await readReplayResult(differentWrite.path)).outcome,
    ).toBe('failed-differently');
    expect(
      JSON.parse(
        await readFile(differentWrite.path, 'utf8'),
      ),
    ).toEqual(differentWrite.evidence);
  });
});
