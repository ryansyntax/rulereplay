import * as fc from 'fast-check';
import {
  agree,
  allOrNothing,
  atomic,
  invariant,
  metamorph,
  oneWinner,
  parity,
  race,
  transform,
  unchanged,
} from '@rulereplay/core';

type Status = 'GREEN' | 'RED';

interface ComplianceWorld {
  required: string[];
  approved: string[];
}

interface ComplianceTruth {
  status: Status;
  missingRequirementIds: string[];
}

const requirementIds = [
  'insurance',
  'safety-plan',
  'training',
  'custom-01',
] as const;

const complianceWorld = fc
  .uniqueArray(fc.constantFrom(...requirementIds), {
    minLength: 1,
    maxLength: requirementIds.length,
  })
  .chain(required =>
    fc.subarray(required).map(approved => ({
      required,
      approved,
    })),
  );

const coreCompliance = (
  world: ComplianceWorld,
): ComplianceTruth => {
  const approved = new Set(world.approved);
  const missingRequirementIds = world.required
    .filter(requirement => !approved.has(requirement))
    .sort();
  return {
    status:
      missingRequirementIds.length === 0 ? 'GREEN' : 'RED',
    missingRequirementIds,
  };
};

const reportCompliance = (
  world: ComplianceWorld,
): ComplianceTruth => {
  const missingRequirementIds: string[] = [];
  for (const requirement of world.required) {
    let found = false;
    for (const approved of world.approved) {
      if (approved === requirement) {
        found = true;
        break;
      }
    }
    if (!found) missingRequirementIds.push(requirement);
  }
  missingRequirementIds.sort();
  return {
    status:
      missingRequirementIds.length > 0 ? 'RED' : 'GREEN',
    missingRequirementIds,
  };
};

export const missingWorkNeverGreen = invariant({
  id: 'example.compliance.missing-work-never-green',
  description:
    'Missing required evidence can never produce GREEN.',
  tags: ['critical', 'example'],
  covers: ['example-compliance-status'],
  given: complianceWorld,
  run: coreCompliance,
  must: ({ result }) => {
    if (
      result.missingRequirementIds.length > 0 &&
      result.status === 'GREEN'
    ) {
      throw new Error('Missing evidence produced GREEN.');
    }
  },
});

export const requirementOrderIsSemanticNoOp = metamorph({
  id: 'example.template.requirement-order-is-semantic-no-op',
  description:
    'Requirement ordering does not change compliance meaning.',
  tags: ['example'],
  given: complianceWorld,
  change: transform<ComplianceWorld>(
    'reverse requirement order',
    world => ({
      ...world,
      required: [...world.required].reverse(),
    }),
  ),
  run: coreCompliance,
  must: unchanged(),
});

export const reportsPreserveCompliance = parity({
  id: 'example.reports.preserve-core-compliance',
  description:
    'The core engine and report preserve exact compliance truth.',
  tags: ['critical', 'example'],
  covers: ['example-report-compliance'],
  given: complianceWorld,
  authorities: {
    core: coreCompliance,
    report: reportCompliance,
  },
  must: agree(),
});

interface SubmissionWorld {
  effects: {
    request: boolean;
    audit: boolean;
    outbox: boolean;
  };
}

export const submissionCommitsTogether = atomic<
  SubmissionWorld,
  SubmissionWorld['effects']
>({
  id: 'example.submission.effects-commit-together',
  description:
    'The submission, audit event, and outbox intent commit together.',
  tags: ['critical', 'example'],
  covers: ['example-submission-transaction'],
  given: {
    effects: {
      request: false,
      audit: false,
      outbox: false,
    },
  },
  failAt: [
    'submission.after-request',
    'submission.after-audit',
  ],
  async act(world, { probe }) {
    const transaction = structuredClone(world.effects);
    transaction.request = true;
    await probe.hit('submission.after-request');
    transaction.audit = true;
    await probe.hit('submission.after-audit');
    transaction.outbox = true;
    world.effects = transaction;
  },
  observe: world => structuredClone(world.effects),
  must: allOrNothing({
    effects: ['request', 'audit', 'outbox'],
  }),
});

interface ReminderWorld {
  claimed: boolean;
  providerCalls: number;
}

export const oneReminderWins = race<
  ReminderWorld,
  ReminderWorld
>({
  id: 'example.reminders.one-occurrence-per-cooldown',
  description:
    'Concurrent reminder attempts produce one provider call.',
  tags: ['critical', 'example'],
  covers: ['example-reminder-deduplication'],
  given: {
    claimed: false,
    providerCalls: 0,
  },
  contenders: {
    count: 8,
    act(world) {
      if (world.claimed) return { status: 429 };
      world.claimed = true;
      world.providerCalls += 1;
      return { status: 202 };
    },
  },
  observe: world => structuredClone(world),
  must: oneWinner({
    loserStatus: 429,
    providerCalls: 1,
  }),
});

export const supplierAssurance = [
  missingWorkNeverGreen,
  requirementOrderIsSemanticNoOp,
  reportsPreserveCompliance,
  submissionCommitsTogether,
  oneReminderWins,
] as const;
