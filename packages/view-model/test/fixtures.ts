import type {
  LawKind,
  Receipt,
  ShrinkProvenance,
  UnknownRecord,
} from '@rulereplay/core';
import {
  measureComplexity,
} from '@rulereplay/core';

const createdAt = '2026-07-28T10:42:18.114Z';

const singleShrink = (
  world: unknown,
): ShrinkProvenance => ({
  source: 'single-case',
  complete: true,
  seed: 42,
  path: '0',
  count: 0,
  durationMs: 0,
  initial: {
    index: 0,
    path: '0',
    world,
  },
  accepted: [],
  final: {
    index: 0,
    path: '0',
    world,
  },
});

const receipt = (options: {
  readonly id: string;
  readonly lawId: string;
  readonly lawKind: LawKind;
  readonly description: string;
  readonly tier?: string;
  readonly runId?: string;
  readonly world: unknown;
  readonly observations: unknown;
  readonly history?: readonly UnknownRecord[];
  readonly transformations?: readonly string[];
  readonly error: string;
  readonly shrink?: ShrinkProvenance;
  readonly changedWorld?: unknown;
  readonly failurePaths?: readonly string[];
  readonly comparison?: {
    readonly normalisedPaths?: readonly string[];
    readonly omittedPaths?: readonly string[];
  };
}): Receipt => {
  const shrink =
    options.shrink ?? singleShrink(options.world);
  return {
  receiptVersion: 4,
  id: options.id,
  lawId: options.lawId,
  lawKind: options.lawKind,
  description: options.description,
  tier: options.tier ?? 'pure',
  seed: 42,
  path: shrink.path,
  shrinkCount: shrink.count,
  shrink,
  world: options.world,
  observations: options.observations,
  history: options.history ?? [],
  ...(options.transformations
    ? { transformations: options.transformations }
    : {}),
  error: {
    name: 'RuleReplayAssertionError',
    message: options.error,
  },
  environment: {
    node: 'v24.4.1',
    platform: 'darwin',
    arch: 'arm64',
    ruleReplayVersion: '0.1.0',
    postgres: '17.2',
  },
  createdAt,
  replay: `npx rulereplay replay ${options.id}`,
  evidence: {
    failureIdentity: {
      lawId: options.lawId,
      relation:
        options.lawKind === 'parity'
          ? 'agree'
          : options.lawKind === 'metamorph'
            ? 'unchanged'
            : options.lawKind === 'atomic'
              ? 'allOrNothing'
              : options.lawKind === 'race'
                ? 'never'
                : 'custom',
      classification: 'assertion',
      paths: options.failurePaths ?? ['observations'],
    },
    ...(options.changedWorld === undefined
      ? {}
      : { changedWorld: options.changedWorld }),
    sourceLocations: [],
    stateTransitions: [],
    shrink: {
      attempted: shrink.count,
      accepted: shrink.count,
      rejectedDifferentFailure: 0,
      attempts: shrink.accepted.map((step, index) => ({
        index: index + 1,
        outcome: 'accepted' as const,
        world: step.world,
        failureIdentity: {
          lawId: options.lawId,
          relation:
            options.lawKind === 'parity'
              ? 'agree'
              : options.lawKind === 'metamorph'
                ? 'unchanged'
                : options.lawKind === 'atomic'
                  ? 'allOrNothing'
                  : options.lawKind === 'race'
                    ? 'never'
                    : 'custom',
          classification: 'assertion',
          paths:
            options.failurePaths ?? ['observations'],
        },
      })),
      originalComplexity: measureComplexity(
        shrink.initial?.world ?? options.world,
      ),
      minimalComplexity: measureComplexity(options.world),
    },
    execution: {
      runId:
        options.runId ??
        `fixture-${options.lawKind}-run`,
      requestedRuns: 1,
      executedCases: shrink.count + 1,
      successfulCases: 0,
      caseIndex: 0,
      tiers: [
        {
          tier: options.tier ?? 'pure',
          status: 'failed',
          authoritative:
            (options.tier ?? 'pure') !== 'pure',
          detail: 'Recorded failing execution.',
        },
      ],
    },
    artifacts: [],
    comparison: {
      normalisedPaths:
        options.comparison?.normalisedPaths ?? [],
      omittedPaths:
        options.comparison?.omittedPaths ?? [],
    },
    display: {
      worldFields: [],
    },
  },
  };
};

const minimalRaceWorld = {
  share: {
    id: 'share-1',
    status: 'active',
    recipientToken: '[REDACTED]',
  },
  documents: [{ id: 'document-1', selected: true }],
  contenders: ['download-request', 'revocation-request'],
};

const raceShrink: ShrinkProvenance = {
  source: 'fast-check',
  complete: true,
  seed: 42,
  path: '0:1:0:2',
  count: 3,
  durationMs: 14_200,
  initial: {
    index: 0,
    path: '0',
    world: {
      share: {
        id: 'share-1',
        status: 'active',
        recipientToken: '[REDACTED]',
      },
      documents: Array.from({ length: 12 }, (_, index) => ({
        id: `document-${String(index + 1)}`,
        selected: index === 0,
      })),
      contenders: Array.from(
        { length: 8 },
        (_, index) => `request-${String(index + 1)}`,
      ),
      auditNoise: ['read', 'flush', 'lookup'],
    },
  },
  accepted: [
    {
      index: 1,
      path: '0:1',
      world: {
        ...minimalRaceWorld,
        documents: Array.from({ length: 12 }, (_, index) => ({
          id: `document-${String(index + 1)}`,
          selected: index === 0,
        })),
        auditNoise: ['read', 'flush', 'lookup'],
      },
    },
    {
      index: 2,
      path: '0:1:0',
      world: {
        ...minimalRaceWorld,
        auditNoise: ['read'],
      },
    },
    {
      index: 3,
      path: '0:1:0:2',
      world: minimalRaceWorld,
    },
  ],
  final: {
    index: 3,
    path: '0:1:0:2',
    world: minimalRaceWorld,
  },
};

export const raceReceipt = receipt({
  id: 'RULEREPLAY-0042',
  lawId: 'share.revocation-wins-over-download',
  lawKind: 'race',
  description:
    'Once revocation commits, no new download URL may be minted.',
  tier: 'route',
  world: minimalRaceWorld,
  observations: {
    share: {
      status: 'revoked',
      revokedAt: createdAt,
    },
    storage: {
      signerCalls: 1,
    },
    response: {
      status: 307,
    },
  },
  history: [
    {
      type: 'race-schedule',
      evidence: {
        version: 1,
        name: 'revocation before signing',
        planned: [
          {
            contender: 0,
            checkpoint: 'download.after-load',
          },
          {
            contender: 1,
            checkpoint: 'revocation.after-commit',
          },
          {
            contender: 0,
            checkpoint: 'download.before-sign',
          },
        ],
        arrivals: [
          {
            contender: 0,
            checkpoint: 'download.after-load',
            order: 0,
          },
          {
            contender: 0,
            checkpoint: 'download.before-sign',
            order: 1,
          },
          {
            contender: 1,
            checkpoint: 'revocation.after-commit',
            order: 2,
          },
        ],
        released: [
          {
            contender: 0,
            checkpoint: 'download.after-load',
          },
          {
            contender: 1,
            checkpoint: 'revocation.after-commit',
          },
          {
            contender: 0,
            checkpoint: 'download.before-sign',
          },
        ],
        timeoutMs: 1_000,
        complete: true,
      },
    },
    {
      id: 'share-loaded',
      type: 'state',
      actor: 'Download route',
      label: 'Load active share',
      before: {
        share: {
          status: 'unknown',
        },
      },
      after: {
        share: {
          status: 'active',
        },
      },
    },
    {
      id: 'revocation-committed',
      type: 'state',
      actor: 'Revocation route',
      label: 'Commit revocation',
      before: {
        share: {
          status: 'active',
          revokedAt: null,
        },
      },
      after: {
        share: {
          status: 'revoked',
          revokedAt: createdAt,
        },
      },
    },
    {
      id: 'storage-signed',
      type: 'provider-call',
      actor: 'Storage signer',
      label: 'Mint signed download URL',
      outcome: 'accepted',
    },
    {
      id: 'redirect-returned',
      type: 'response',
      actor: 'Download route',
      label: 'Return HTTP 307',
      status: 307,
    },
  ],
  error:
    'The storage signer granted new access after revocation committed.',
  shrink: raceShrink,
  failurePaths: ['storage.signerCalls'],
});

export const invariantReceipt = receipt({
  id: 'RULEREPLAY-0101',
  lawId: 'refund.never-exceeds-capture',
  lawKind: 'invariant',
  description:
    'Refunded amount must not exceed captured amount.',
  world: {
    capturedCents: 10_000,
    refundedCents: 10_001,
  },
  observations: {
    capturedCents: 10_000,
    refundedCents: 10_001,
  },
  error:
    'Refunded amount exceeded captured amount by 1 cent.',
});

export const metamorphReceipt = receipt({
  id: 'RULEREPLAY-0102',
  lawId: 'cart.line-order-preserves-total',
  lawKind: 'metamorph',
  description:
    'Reordering cart lines must preserve the order total.',
  world: {
    lines: [
      { sku: 'A', quantity: 2 },
      { sku: 'B', quantity: 3 },
      { sku: 'C', quantity: 1 },
    ],
  },
  observations: {
    before: {
      totalCents: 8_400,
      currency: 'GBP',
    },
    after: {
      totalCents: 8_500,
      currency: 'GBP',
    },
  },
  transformations: ['reverse line order'],
  changedWorld: {
    lines: [
      { sku: 'C', quantity: 1 },
      { sku: 'B', quantity: 3 },
      { sku: 'A', quantity: 2 },
    ],
  },
  error:
    'Observed business meaning changed after reverse line order.',
});

export const parityReceipt = receipt({
  id: 'RULEREPLAY-0103',
  lawId: 'order.total-authorities-agree',
  lawKind: 'parity',
  description:
    'Every order authority must agree on the canonical total.',
  tier: 'postgres',
  world: {
    orderId: 'order-1',
  },
  observations: {
    cartPage: {
      totalCents: 10_900,
      currency: 'GBP',
    },
    checkoutRoute: {
      totalCents: 10_100,
      currency: 'GBP',
    },
    database: {
      totalCents: 10_100,
      currency: 'GBP',
    },
    confirmationEmail: {
      totalCents: 10_900,
      currency: 'GBP',
    },
  },
  error:
    'Cart Page and Checkout Route disagree at totalCents.',
  comparison: {
    normalisedPaths: ['currency'],
    omittedPaths: ['renderedAt', 'requestId'],
  },
});

export const atomicReceipt = receipt({
  id: 'RULEREPLAY-0104',
  lawId: 'checkout.effects-commit-together',
  lawKind: 'atomic',
  description:
    'Checkout effects must commit all together or not at all.',
  tier: 'postgres',
  world: {
    orderId: 'order-1',
    sku: 'SKU-1',
  },
  observations: {
    initial: {
      order: false,
      inventory: false,
      payment: false,
      audit: false,
      outbox: false,
    },
    success: {
      order: true,
      inventory: true,
      payment: true,
      audit: true,
      outbox: true,
    },
    attempts: [
      {
        failpoint: 'checkout.before-outbox',
        hit: true,
        returned: false,
        error: {
          name: 'RuleReplayFailpointError',
          message:
            'Injected failure at checkout.before-outbox.',
        },
        observation: {
          order: true,
          inventory: true,
          payment: true,
          audit: true,
          outbox: false,
        },
      },
    ],
  },
  history: [
    {
      type: 'probe',
      failpoint: 'checkout.before-outbox',
      at: createdAt,
    },
  ],
  error:
    'Partial commit at "checkout.before-outbox": order=committed, inventory=committed, payment=committed, audit=committed, outbox=rolled-back.',
});

export const receiptsByKind = {
  invariant: invariantReceipt,
  metamorph: metamorphReceipt,
  parity: parityReceipt,
  atomic: atomicReceipt,
  race: raceReceipt,
} as const;
