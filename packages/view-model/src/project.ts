import {
  stableStringify,
} from '@rulereplay/core';
import type {
  ComplexityMeasure,
  FindingViewModel,
  ProjectFindingIssueView,
  ProjectFindingView,
  ProjectLawHistoryView,
  ProjectRunSummaryView,
  ProjectRecurringFailureView,
  ProjectViewModel,
} from './types.js';

const timestamp = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const minimalSummary = (
  measure: ComplexityMeasure,
): string => {
  const domain = Object.entries(measure.domain)
    .filter(([, count]) => count > 0)
    .slice(0, 3)
    .map(
      ([label, count]) =>
        `${String(count)} ${label}`,
    );
  if (domain.length > 0) return domain.join(' · ');
  const facts = [
    measure.contenderCount > 0
      ? `${String(measure.contenderCount)} contender${
          measure.contenderCount === 1 ? '' : 's'
        }`
      : undefined,
    measure.eventCount > 0
      ? `${String(measure.eventCount)} event${
          measure.eventCount === 1 ? '' : 's'
        }`
      : undefined,
    measure.collectionItems > 0
      ? `${String(measure.collectionItems)} collection item${
          measure.collectionItems === 1 ? '' : 's'
        }`
      : undefined,
  ].filter(
    (value): value is string => value !== undefined,
  );
  return facts.length > 0
    ? facts.join(' · ')
    : `${String(measure.objectNodes)} object node${
        measure.objectNodes === 1 ? '' : 's'
      }`;
};

const failureIdentity = (
  finding: FindingViewModel,
) =>
  finding.shrinking.identity.status === 'recorded'
    ? finding.shrinking.identity.value
    : undefined;

const recurringIdentity = (
  finding: FindingViewModel,
): string | undefined => {
  const identity = failureIdentity(finding);
  return identity
    ? stableStringify({
        lawId: identity.lawId,
        relation: identity.relation,
        classification: identity.classification,
        paths: [...identity.paths].sort(),
      })
    : undefined;
};

const projectFinding = (
  finding: FindingViewModel,
): ProjectFindingView => {
  const recurringKey = recurringIdentity(finding);
  const execution =
    finding.raw.receipt.evidence.execution;
  return {
    findingId: finding.identity.findingId,
    lawId: finding.identity.lawId,
    lawKind: finding.identity.lawKind,
    lawKindLabel: finding.identity.lawKindLabel,
    rule: finding.rule.statement,
    tier: finding.identity.tier,
    tierLabel: finding.identity.tierLabel,
    createdAt: finding.identity.createdAt,
    integrityStatus: finding.integrity.status,
    integrityLabel: finding.integrity.label,
    replayStatus: finding.replay.status,
    replayLabel: finding.replay.label,
    minimalSummary: minimalSummary(
      finding.shrinking.minimal,
    ),
    redactedCount: finding.redaction.count,
    ...(execution.runId
      ? { runId: execution.runId }
      : {}),
    ...(execution.plan
      ? { plan: execution.plan }
      : {}),
    ...(recurringKey ? { recurringKey } : {}),
  };
};

const runSummaries = (
  findings: readonly FindingViewModel[],
): readonly ProjectRunSummaryView[] => {
  const groups = new Map<
    string,
    FindingViewModel[]
  >();
  for (const finding of findings) {
    const runId =
      finding.raw.receipt.evidence.execution.runId;
    if (!runId) continue;
    const existing = groups.get(runId) ?? [];
    existing.push(finding);
    groups.set(runId, existing);
  }
  return [...groups.entries()]
    .map(([runId, members]) => {
      const ordered = [...members].sort(
        (left, right) =>
          timestamp(left.identity.createdAt) -
          timestamp(right.identity.createdAt),
      );
      const plans = [
        ...new Set(
          ordered.flatMap(finding => {
            const plan =
              finding.raw.receipt.evidence.execution
                .plan;
            return plan ? [plan] : [];
          }),
        ),
      ];
      return {
        runId,
        ...(plans.length === 1
          ? { plan: plans[0] }
          : {}),
        findingCount: ordered.length,
        lawCount: new Set(
          ordered.map(
            finding => finding.identity.lawId,
          ),
        ).size,
        laws: [
          ...new Set(
            ordered.map(
              finding => finding.identity.lawId,
            ),
          ),
        ].sort(),
        tiers: [
          ...new Set(
            ordered.map(
              finding => finding.identity.tier,
            ),
          ),
        ].sort(),
        firstRecorded:
          ordered[0]!.identity.createdAt,
        lastRecorded:
          ordered.at(-1)!.identity.createdAt,
        reproduced: ordered.filter(
          finding =>
            finding.repair.status === 'reproduced',
        ).length,
        fixed: ordered.filter(
          finding => finding.repair.status === 'fixed',
        ).length,
        unreplayed: ordered.filter(
          finding =>
            finding.replay.status === 'not-replayed',
        ).length,
        integrityWarnings: ordered.filter(
          finding =>
            ![
              'verified',
              'bundle-matched',
            ].includes(finding.integrity.status),
        ).length,
      };
    })
    .sort(
      (left, right) =>
        timestamp(right.lastRecorded) -
          timestamp(left.lastRecorded) ||
        right.runId.localeCompare(left.runId),
    );
};

const recurringGroups = (
  findings: readonly FindingViewModel[],
): readonly ProjectRecurringFailureView[] => {
  const groups = new Map<
    string,
    FindingViewModel[]
  >();
  for (const finding of findings) {
    const key = recurringIdentity(finding);
    if (!key) continue;
    const existing = groups.get(key) ?? [];
    existing.push(finding);
    groups.set(key, existing);
  }
  return [...groups.values()]
    .filter(members => members.length > 1)
    .map(members => {
      const ordered = [...members].sort(
        (left, right) =>
          timestamp(right.identity.createdAt) -
          timestamp(left.identity.createdAt),
      );
      const identity = failureIdentity(ordered[0]!)!;
      return {
        key: '',
        lawId: identity.lawId,
        relation: identity.relation,
        classification: identity.classification,
        paths: identity.paths,
        count: ordered.length,
        findingIds: ordered.map(
          finding => finding.identity.findingId,
        ),
        firstSeen: ordered.at(-1)!.identity.createdAt,
        lastSeen: ordered[0]!.identity.createdAt,
      };
    })
    .sort(
      (left, right) =>
        right.count - left.count ||
        timestamp(right.lastSeen) -
          timestamp(left.lastSeen),
    )
    .map((group, index) => ({
      ...group,
      key: `recurring-${String(index + 1)}`,
    }));
};

const lawHistories = (
  findings: readonly FindingViewModel[],
): readonly ProjectLawHistoryView[] => {
  const groups = new Map<
    string,
    FindingViewModel[]
  >();
  for (const finding of findings) {
    const existing =
      groups.get(finding.identity.lawId) ?? [];
    existing.push(finding);
    groups.set(finding.identity.lawId, existing);
  }
  return [...groups.entries()]
    .map(([lawId, members]) => {
      const ordered = [...members].sort(
        (left, right) =>
          timestamp(right.identity.createdAt) -
          timestamp(left.identity.createdAt),
      );
      return {
        lawId,
        count: ordered.length,
        firstSeen: ordered.at(-1)!.identity.createdAt,
        lastSeen: ordered[0]!.identity.createdAt,
        tiers: [
          ...new Set(
            ordered.map(
              finding => finding.identity.tier,
            ),
          ),
        ].sort(),
        latestReplayLabel:
          ordered[0]!.replay.label,
      };
    })
    .sort(
      (left, right) =>
        timestamp(right.lastSeen) -
        timestamp(left.lastSeen),
    );
};

export const createProjectViewModel = (options: {
  readonly findings: readonly FindingViewModel[];
  readonly issues?: readonly ProjectFindingIssueView[];
  readonly generatedAt?: string;
}): ProjectViewModel => {
  const ordered = [...options.findings].sort(
    (left, right) =>
      timestamp(right.identity.createdAt) -
        timestamp(left.identity.createdAt) ||
      right.identity.findingId.localeCompare(
        left.identity.findingId,
      ),
  );
  const findings = ordered.map(projectFinding);
  const runs = runSummaries(ordered);
  return Object.freeze({
    generatedAt:
      options.generatedAt ??
      ordered[0]?.identity.createdAt ??
      '1970-01-01T00:00:00.000Z',
    findings: Object.freeze(findings),
    runs: Object.freeze(runs),
    recurringFailures: Object.freeze(
      recurringGroups(ordered),
    ),
    histories: Object.freeze(lawHistories(ordered)),
    issues: Object.freeze([...(options.issues ?? [])]),
    totals: Object.freeze({
      findings: findings.length,
      runs: runs.length,
      laws: new Set(
        findings.map(finding => finding.lawId),
      ).size,
      reproduced: ordered.filter(
        finding =>
          finding.repair.status === 'reproduced',
      ).length,
      fixed: ordered.filter(
        finding => finding.repair.status === 'fixed',
      ).length,
      unreplayed: findings.filter(
        finding =>
          finding.replayStatus === 'not-replayed',
      ).length,
      integrityWarnings: findings.filter(
        finding =>
          ![
            'verified',
            'bundle-matched',
          ].includes(finding.integrityStatus),
      ).length,
    }),
    filters: Object.freeze({
      laws: Object.freeze([
        ...new Set(
          findings.map(finding => finding.lawId),
        ),
      ].sort()),
      kinds: Object.freeze([
        ...new Set(
          findings.map(finding => finding.lawKind),
        ),
      ].sort()),
      tiers: Object.freeze([
        ...new Set(
          findings.map(finding => finding.tier),
        ),
      ].sort()),
      replayStatuses: Object.freeze([
        ...new Set(
          findings.map(
            finding => finding.replayStatus,
          ),
        ),
      ].sort()),
    }),
  });
};
