import {
  replaySuccessFingerprint,
} from '@rulereplay/core';
import type {
  ReplaySuccess,
} from '@rulereplay/core';
import {
  createProjectViewModel,
  createFindingViewModel,
} from '@rulereplay/view-model';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  atomicReceipt,
  invariantReceipt,
  metamorphReceipt,
  parityReceipt,
  raceReceipt,
  receiptsByKind,
} from './fixtures.js';

const matchingFiles = (
  receipt: typeof raceReceipt,
) => ({
  world: {
    status: 'present' as const,
    path: '/finding/world.json',
    value: receipt.world,
  },
  observations: {
    status: 'present' as const,
    path: '/finding/observations.json',
    value: receipt.observations,
  },
  history: {
    status: 'present' as const,
    path: '/finding/history.json',
    value: receipt.history,
  },
});

describe('@rulereplay/view-model', () => {
  it('creates a specialised, deterministic visual for every law kind', () => {
    for (const [kind, receipt] of Object.entries(
      receiptsByKind,
    )) {
      const first = createFindingViewModel({ receipt });
      const second = createFindingViewModel({ receipt });
      expect(first.primaryVisual.kind).toBe(kind);
      expect(second).toEqual(first);
      expect(first.verdict).toEqual(
        expect.objectContaining({
          status: 'broken',
          label: 'Broken',
        }),
      );
      expect(first.whatBroke.observed.length).toBeGreaterThan(
        0,
      );
      expect(first.whatBroke.summary).toContain(
        receipt.error.message,
      );
    }
  });

  it('groups equal parity authorities and retains product-language names', () => {
    const model = createFindingViewModel({
      receipt: parityReceipt,
    });
    expect(model.primaryVisual.kind).toBe('parity');
    if (model.primaryVisual.kind !== 'parity') return;
    expect(model.primaryVisual.authorities.map(item => item.label)).toEqual([
      'Cart Page',
      'Checkout Route',
      'Database',
      'Confirmation Email',
    ]);
    expect(model.primaryVisual.groups).toHaveLength(2);
    expect(
      model.primaryVisual.authorities.map(item => item.group),
    ).toEqual([1, 2, 2, 1]);
    expect(
      model.primaryVisual.differences.map(change => change.path),
    ).toContain('totalCents');
    expect(
      model.primaryVisual.normalisedPaths,
    ).toEqual(['currency']);
    expect(model.primaryVisual.omittedPaths).toEqual([
      'renderedAt',
      'requestId',
    ]);
  });

  it('derives an atomic effect map without changing the recorded verdict', () => {
    const model = createFindingViewModel({
      receipt: atomicReceipt,
    });
    expect(model.primaryVisual.kind).toBe('atomic');
    if (model.primaryVisual.kind !== 'atomic') return;
    expect(model.primaryVisual.failpoint).toBe(
      'checkout.before-outbox',
    );
    expect(
      Object.fromEntries(
        model.primaryVisual.effects.map(effect => [
          effect.path,
          effect.state,
        ]),
      ),
    ).toEqual({
      audit: 'committed',
      inventory: 'committed',
      order: 'committed',
      outbox: 'rolled-back',
      payment: 'committed',
    });
    expect(model.verdict.message).toBe(
      atomicReceipt.error.message,
    );
  });

  it('keeps ambiguous provider outcomes explicitly ambiguous', () => {
    const model = createFindingViewModel({
      receipt: {
        ...atomicReceipt,
        evidence: {
          ...atomicReceipt.evidence,
          errorDetails: {
            providerBoundary: {
              attempts: [
                {
                  attemptId: 'payment-1',
                  outcome: {
                    status: 'unknown',
                    reason:
                      'connection closed after submission',
                  },
                },
              ],
            },
          },
        },
      },
    });
    expect(model.primaryVisual.kind).toBe('atomic');
    if (model.primaryVisual.kind !== 'atomic') return;
    expect(model.primaryVisual.providerOutcomes).toEqual([
      {
        attemptId: 'payment-1',
        status: 'ambiguous',
        detail: 'connection closed after submission',
      },
    ]);
  });

  it('builds a chronological race view with recorded state changes', () => {
    const model = createFindingViewModel({
      receipt: raceReceipt,
    });
    expect(model.primaryVisual.kind).toBe('race');
    if (model.primaryVisual.kind !== 'race') return;
    expect(model.primaryVisual.scheduleStatus).toBe(
      'recorded-complete',
    );
    expect(model.primaryVisual.lanes).toContain(
      'Revocation route',
    );
    expect(
      model.primaryVisual.events.find(
        event => event.id === 'revocation-committed',
      )?.stateChanges.map(change => change.path),
    ).toEqual([
      'share.revokedAt',
      'share.status',
    ]);
    expect(model.primaryVisual.events.at(-1)).toEqual(
      expect.objectContaining({
        actor: 'RuleReplay',
        kind: 'violation',
      }),
    );
  });

  it('shows accepted shrinking with receipt-recorded failure identity', () => {
    const model = createFindingViewModel({
      receipt: raceReceipt,
    });
    expect(model.shrinking.accepted).toBe(3);
    expect(model.shrinking.steps).toHaveLength(4);
    expect(model.shrinking.original.collectionItems).toBeGreaterThan(
      model.shrinking.minimal.collectionItems,
    );
    expect(model.shrinking.identity.status).toBe('recorded');
    expect(model.shrinking.attempts).toBe(3);
    expect(model.shrinking.removed.length).toBeGreaterThan(0);
  });

  it('uses explicitly recorded failure identity and custom complexity only when supplied', () => {
    const model = createFindingViewModel({
      receipt: raceReceipt,
      visualEvidence: {
        failureIdentity: {
          lawId: raceReceipt.lawId,
          relation: 'never',
          classification: 'forbidden-provider-call',
          paths: ['storage.signerCalls'],
        },
        shrinkSummary: {
          attempted: 286,
          accepted: 41,
          durationMs: 14_200,
        },
        domainComplexity: {
          original: {
            contenders: 8,
            documents: 12,
          },
          minimal: {
            contenders: 2,
            documents: 1,
          },
        },
      },
    });
    expect(model.shrinking.identity.status).toBe('recorded');
    expect(model.shrinking.attempts).toBe(286);
    expect(model.shrinking.accepted).toBe(41);
    expect(model.shrinking.original.domain).toEqual({
      contenders: 8,
      documents: 12,
    });
  });

  it('distinguishes bundle consistency, replay verification, and modified evidence', () => {
    const bundle = createFindingViewModel({
      receipt: raceReceipt,
      files: matchingFiles(raceReceipt),
    });
    expect(bundle.integrity.status).toBe('bundle-matched');

    const replay: ReplaySuccess = {
      version: 1,
      findingId: raceReceipt.id,
      receiptVersion: raceReceipt.receiptVersion,
      receiptFingerprint:
        replaySuccessFingerprint(raceReceipt),
      lawId: raceReceipt.lawId,
      lawKind: raceReceipt.lawKind,
      tier: raceReceipt.tier,
      seed: raceReceipt.seed,
      path: raceReceipt.path,
      replayedAt: '2026-07-28T12:00:00.000Z',
      runtime: {
        node: 'v24.4.1',
        ruleReplayVersion: '0.1.0',
      },
    };
    const verified = createFindingViewModel({
      receipt: raceReceipt,
      files: matchingFiles(raceReceipt),
      replay: {
        status: 'present',
        path: '/finding/replay-success.json',
        value: replay,
      },
    });
    expect(verified.integrity.status).toBe('verified');
    expect(verified.replay.status).toBe(
      'passed-after-repair',
    );

    const modified = createFindingViewModel({
      receipt: raceReceipt,
      files: {
        ...matchingFiles(raceReceipt),
        history: {
          status: 'present',
          path: '/finding/history.json',
          value: [],
        },
      },
    });
    expect(modified.integrity.status).toBe('failed');
    expect(
      modified.integrity.files.find(
        file => file.name === 'history.json',
      )?.status,
    ).toBe('modified');
  });

  it('labels migrated schemas, redaction markers, and unavailable v3 facts', () => {
    const {
      failureIdentity: _failureIdentity,
      ...legacyEvidence
    } = raceReceipt.evidence;
    const legacyReceipt = {
      ...raceReceipt,
      evidence: legacyEvidence,
    };
    const model = createFindingViewModel({
      receipt: legacyReceipt,
      rawReceiptVersion: 2,
    });
    expect(model.integrity.migratedInMemory).toBe(true);
    expect(model.compatibility.messages.join(' ')).toContain(
      'migrated in memory',
    );
    expect(model.redaction.paths).toContain(
      'world.share.recipientToken',
    );
    expect(model.redaction.count).toBeGreaterThan(0);
  });

  it('summarises very large race histories deterministically', () => {
    const history = Array.from(
      { length: 1_500 },
      (_, index) => ({
        id: `event-${String(index)}`,
        type: 'event',
        actor: index % 2 === 0 ? 'Worker A' : 'Worker B',
        label: `Event ${String(index)}`,
      }),
    );
    const receipt = {
      ...raceReceipt,
      history,
    };
    const model = createFindingViewModel({ receipt });
    expect(model.primaryVisual.kind).toBe('race');
    if (model.primaryVisual.kind !== 'race') return;
    expect(model.primaryVisual.totalEvents).toBe(1_501);
    expect(model.primaryVisual.events).toHaveLength(1_501);
    expect(model.primaryVisual.hiddenEvents).toBe(1_500);
  });

  it('keeps invariant and metamorph evidence separate from inferred facts', () => {
    const invariant = createFindingViewModel({
      receipt: invariantReceipt,
    });
    expect(invariant.primaryVisual.kind).toBe('invariant');
    const metamorph = createFindingViewModel({
      receipt: metamorphReceipt,
    });
    expect(metamorph.primaryVisual.kind).toBe('metamorph');
    if (metamorph.primaryVisual.kind !== 'metamorph') return;
    expect(metamorph.primaryVisual.changedWorldStatus).toBe(
      'recorded',
    );
    expect(metamorph.primaryVisual.differences).toEqual([
      expect.objectContaining({
        path: 'totalCents',
        before: 8_400,
        after: 8_500,
      }),
    ]);
  });

  it('uses recorded product-language collection labels in the minimal proof', () => {
    const receipt = {
      ...raceReceipt,
      world: {
        documents: [{ id: 'document-1' }],
      },
      evidence: {
        ...raceReceipt.evidence,
        display: {
          worldFields: [
            {
              path: 'documents',
              singular: 'document',
              plural: 'documents',
            },
          ],
        },
      },
    };
    const model = createFindingViewModel({ receipt });
    expect(model.minimalProof.world).toEqual([
      expect.objectContaining({
        label: 'Documents',
        value: '1 document',
      }),
    ]);
  });

  it('builds deterministic project totals, history, and recurring failure groups', () => {
    const first = createFindingViewModel({
      receipt: raceReceipt,
    });
    const second = createFindingViewModel({
      receipt: {
        ...raceReceipt,
        id: 'RULEREPLAY-0043',
        createdAt: '2026-07-29T10:42:18.114Z',
        replay:
          'npx rulereplay replay RULEREPLAY-0043',
      },
    });
    const unrelated = createFindingViewModel({
      receipt: invariantReceipt,
    });
    const project = createProjectViewModel({
      findings: [first, second, unrelated],
      issues: [
        {
          target: 'RULEREPLAY-9999',
          message: 'receipt is malformed',
        },
      ],
    });
    const repeated = project.recurringFailures[0];

    expect(project.totals).toEqual(
      expect.objectContaining({
        findings: 3,
        runs: 2,
        laws: 2,
        unreplayed: 3,
      }),
    );
    expect(project.findings[0]?.findingId).toBe(
      'RULEREPLAY-0043',
    );
    expect(repeated).toEqual(
      expect.objectContaining({
        lawId: raceReceipt.lawId,
        count: 2,
        findingIds: [
          'RULEREPLAY-0043',
          'RULEREPLAY-0042',
        ],
      }),
    );
    expect(
      project.histories.find(
        history => history.lawId === raceReceipt.lawId,
      )?.count,
    ).toBe(2);
    expect(
      project.runs.find(
        run =>
          run.runId ===
          raceReceipt.evidence.execution.runId,
      ),
    ).toEqual(
      expect.objectContaining({
        findingCount: 2,
        lawCount: 1,
        unreplayed: 2,
      }),
    );
    expect(
      createProjectViewModel({
        findings: [first, second, unrelated],
        issues: project.issues,
      }),
    ).toEqual(project);
  });
});
