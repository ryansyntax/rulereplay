import {
  semanticDiff,
  stableStringify,
} from '@rulereplay/core';
import type {
  Receipt,
  SemanticChange,
} from '@rulereplay/core';
import type {
  AtomicEffectView,
  AtomicProbeView,
  AtomicProviderOutcomeView,
  AtomicVisualView,
  InvariantVisualView,
  LawVisualView,
  MetamorphVisualView,
  ParityVisualView,
  RaceEventView,
  RaceVisualView,
  SourceLocationEvidence,
  VisualEvidenceMetadata,
} from './types.js';
import {
  historyLabel,
  humanLabel,
  isRecord,
  transitionChanges,
  valueAtPath,
  valueText,
  valuesEqual,
} from './value.js';

const invariantVisual = (
  receipt: Receipt,
): InvariantVisualView => ({
  kind: 'invariant',
  observed: receipt.observations,
  observedText: valueText(receipt.observations),
  required:
    receipt.description ??
    `The invariant "${receipt.lawId}" must hold.`,
  textAlternative: [
    receipt.description ?? receipt.lawId,
    `Observed: ${valueText(receipt.observations, 600)}`,
    `Violation: ${receipt.error.message}`,
  ].join(' '),
});

const metamorphVisual = (
  receipt: Receipt,
): MetamorphVisualView => {
  const observations = isRecord(receipt.observations)
    ? receipt.observations
    : {};
  const before = observations.before;
  const after = observations.after;
  const differences =
    before === undefined || after === undefined
      ? []
      : semanticDiff(before, after);
  const transformations = receipt.transformations ?? [];
  return {
    kind: 'metamorph',
    originalWorld: receipt.world,
    ...(receipt.evidence.changedWorld === undefined
      ? {}
      : { changedWorld: receipt.evidence.changedWorld }),
    changedWorldStatus:
      receipt.evidence.changedWorld === undefined
        ? 'missing'
        : 'recorded',
    transformations,
    before,
    after,
    differences,
    textAlternative: [
      `Original observation: ${valueText(before, 400)}.`,
      `Transformations: ${
        transformations.length > 0
          ? transformations.join(', ')
          : 'not recorded'
      }.`,
      `Changed observation: ${valueText(after, 400)}.`,
      `Violation: ${receipt.error.message}`,
    ].join(' '),
  };
};

const parityVisual = (
  receipt: Receipt,
): ParityVisualView => {
  const observations = isRecord(receipt.observations)
    ? Object.entries(receipt.observations)
    : [['observation', receipt.observations] as const];
  const groupByValue = new Map<string, number>();
  const groupNames = new Map<number, string[]>();
  let nextGroup = 1;
  const authorities = observations.map(([name, observation]) => {
    const fingerprint = stableStringify(observation);
    let group = groupByValue.get(fingerprint);
    if (group === undefined) {
      group = nextGroup;
      nextGroup += 1;
      groupByValue.set(fingerprint, group);
    }
    const names = groupNames.get(group) ?? [];
    names.push(name);
    groupNames.set(group, names);
    return {
      name,
      label: humanLabel(name),
      observation,
      observationText: valueText(observation),
      group,
    };
  });
  const groups = [...groupNames.entries()].map(([id, names]) => ({
    id,
    label:
      id <= 26
        ? `Group ${String.fromCharCode(64 + id)}`
        : `Group ${String(id)}`,
    authorities: names,
  }));
  const first = authorities[0];
  const differences: SemanticChange[] = [];
  if (first) {
    for (const authority of authorities.slice(1)) {
      if (authority.group !== first.group) {
        differences.push(
          ...semanticDiff(
            first.observation,
            authority.observation,
          ),
        );
      }
    }
  }
  return {
    kind: 'parity',
    authorities,
    groups,
    differences,
    normalisationStatus:
      receipt.evidence.comparison.normalisedPaths
          .length > 0 ||
        receipt.evidence.comparison.omittedPaths.length > 0
        ? 'recorded'
        : 'unavailable',
    normalisedPaths:
      receipt.evidence.comparison.normalisedPaths,
    omittedPaths:
      receipt.evidence.comparison.omittedPaths,
    textAlternative: [
      ...authorities.map(
        authority =>
          `${authority.label}: ${valueText(
            authority.observation,
            300,
          )}, ${groups.find(group => group.id === authority.group)?.label ?? 'ungrouped'}.`,
      ),
      `Violation: ${receipt.error.message}`,
    ].join(' '),
  };
};

const effectState = (
  initial: unknown,
  success: unknown,
  failed: unknown,
): AtomicEffectView['state'] => {
  if (failed === undefined) return 'unknown';
  if (valuesEqual(failed, initial)) return 'rolled-back';
  if (valuesEqual(failed, success)) return 'committed';
  return 'partial';
};

interface AtomicAttemptValue {
  readonly failpoint: string;
  readonly hit: boolean;
  readonly returned: boolean;
  readonly error: unknown;
  readonly observation: unknown;
}

const atomicAttempts = (
  observations: Record<string, unknown>,
): readonly AtomicAttemptValue[] => {
  const attempts = observations.attempts;
  if (!Array.isArray(attempts)) return [];
  return attempts.flatMap(item => {
    if (!isRecord(item)) return [];
    const failpoint =
      typeof item.failpoint === 'string'
        ? item.failpoint
        : 'Unlabelled failpoint';
    return [
      {
        failpoint,
        hit: item.hit === true,
        returned: item.returned === true,
        error: item.error,
        observation: item.observation,
      },
    ];
  });
};

const mentionedFailpoint = (
  receipt: Receipt,
  attempts: readonly AtomicAttemptValue[],
): AtomicAttemptValue | undefined => {
  const explicit = attempts.find(attempt =>
    receipt.error.message.includes(attempt.failpoint),
  );
  if (explicit) return explicit;
  return attempts.find(attempt => attempt.error !== undefined) ??
    attempts[0];
};

const atomicVisual = (
  receipt: Receipt,
): AtomicVisualView => {
  const observations = isRecord(receipt.observations)
    ? receipt.observations
    : {};
  const initial = observations.initial;
  const success = observations.success;
  const attempts = atomicAttempts(observations);
  const selected = mentionedFailpoint(receipt, attempts);
  const changedPaths =
    initial === undefined || success === undefined
      ? []
      : semanticDiff(initial, success).map(change => change.path);
  const effects = changedPaths.map(path => {
    const initialValue = valueAtPath(initial, path);
    const successValue = valueAtPath(success, path);
    const failedValue = valueAtPath(
      selected?.observation,
      path,
    );
    return {
      path,
      initial: initialValue,
      success: successValue,
      failed: failedValue,
      state: effectState(
        initialValue,
        successValue,
        failedValue,
      ),
    };
  });
  const probes: AtomicProbeView[] = attempts.map(
    (attempt, index) => ({
      index,
      failpoint: attempt.failpoint,
      reached: attempt.hit,
      returned: attempt.returned,
      outcome:
        attempt.error !== undefined
          ? 'failure'
          : attempt.returned
            ? 'success'
            : 'unknown',
    }),
  );
  const errorDetails = isRecord(
    receipt.evidence.errorDetails,
  )
    ? receipt.evidence.errorDetails
    : {};
  const providerBoundary = isRecord(
    errorDetails.providerBoundary,
  )
    ? errorDetails.providerBoundary
    : {};
  const providerAttempts = Array.isArray(
    providerBoundary.attempts,
  )
    ? providerBoundary.attempts
    : [];
  const providerOutcomes: AtomicProviderOutcomeView[] =
    providerAttempts.flatMap(
    (candidate, index) => {
      if (!isRecord(candidate)) return [];
      const outcome = isRecord(candidate.outcome)
        ? candidate.outcome
        : undefined;
      if (
        !outcome ||
        (outcome.status !== 'accepted' &&
          outcome.status !== 'rejected' &&
          outcome.status !== 'unknown')
      ) {
        return [];
      }
      const detail =
        typeof outcome.reason === 'string'
          ? outcome.reason
          : typeof outcome.providerReference ===
                'string'
            ? outcome.providerReference
            : 'No additional provider detail was recorded.';
      return [
        {
          attemptId:
            typeof candidate.attemptId === 'string'
              ? candidate.attemptId
              : `provider-attempt-${String(index + 1)}`,
          status:
            outcome.status === 'unknown'
              ? ('ambiguous' as const)
              : outcome.status,
          detail,
        },
      ];
    },
  );
  const failpoint =
    selected?.failpoint ?? 'Failpoint not recorded';
  return {
    kind: 'atomic',
    failpoint,
    effects,
    probes,
    providerOutcomes,
    textAlternative: [
      `Injected failure: ${failpoint}.`,
      ...effects.map(
        effect =>
          `${humanLabel(effect.path)} was ${effect.state}: initial ${valueText(
            effect.initial,
            120,
          )}, failed ${valueText(effect.failed, 120)}.`,
      ),
      `Violation: ${receipt.error.message}`,
    ].join(' '),
  };
};

const sourceByEvent = (
  sources: readonly SourceLocationEvidence[],
): ReadonlyMap<string, SourceLocationEvidence> =>
  new Map(sources.map(source => [source.eventId, source]));

const entryActor = (
  entry: Record<string, unknown>,
): string => {
  for (const key of ['actor', 'lane', 'authority', 'component']) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) {
      return value;
    }
  }
  if (
    typeof entry.contender === 'number' &&
    Number.isInteger(entry.contender)
  ) {
    return `Contender ${String(entry.contender + 1)}`;
  }
  if (entry.type === 'probe') return 'Application';
  return 'System';
};

const eventDetail = (
  entry: Record<string, unknown>,
): string | undefined => {
  const detail = Object.fromEntries(
    Object.entries(entry).filter(
      ([key]) =>
        ![
          'id',
          'type',
          'actor',
          'lane',
          'authority',
          'component',
          'label',
          'event',
          'checkpoint',
          'name',
          'before',
          'after',
          'stateBefore',
          'stateAfter',
        ].includes(key),
    ),
  );
  return Object.keys(detail).length === 0
    ? undefined
    : valueText(detail, 280);
};

const recordedTransition = (
  entry: Record<string, unknown>,
): readonly SemanticChange[] => {
  const before = entry.before ?? entry.stateBefore;
  const after = entry.after ?? entry.stateAfter;
  return transitionChanges(before, after);
};

const recordedSource = (
  entry: Record<string, unknown>,
  eventId: string,
): SourceLocationEvidence | undefined => {
  const source = isRecord(entry.source)
    ? entry.source
    : entry;
  const file =
    typeof source.file === 'string'
      ? source.file
      : typeof source.sourceFile === 'string'
        ? source.sourceFile
        : undefined;
  if (!file) return undefined;
  return {
    eventId,
    file,
    ...(typeof source.line === 'number' &&
    Number.isInteger(source.line)
      ? { line: source.line }
      : {}),
    ...(typeof source.column === 'number' &&
    Number.isInteger(source.column)
      ? { column: source.column }
      : {}),
    ...(typeof source.symbol === 'string' &&
    source.symbol.trim()
      ? { symbol: source.symbol }
      : {}),
  };
};

interface ScheduleSummary {
  readonly status: RaceVisualView['scheduleStatus'];
  readonly events: readonly RaceEventView[];
}

const scheduleEvents = (
  history: readonly Record<string, unknown>[],
  sources: ReadonlyMap<string, SourceLocationEvidence>,
): ScheduleSummary => {
  const entry = history.find(item => item.type === 'race-schedule');
  if (!entry || !isRecord(entry.evidence)) {
    return { status: 'not-recorded', events: [] };
  }
  const evidence = entry.evidence;
  const released = Array.isArray(evidence.released)
    ? evidence.released
    : [];
  const events = released.flatMap((turn, index) => {
    if (!isRecord(turn)) return [];
    const contender =
      typeof turn.contender === 'number'
        ? turn.contender
        : index;
    const checkpoint =
      typeof turn.checkpoint === 'string'
        ? turn.checkpoint
        : `Checkpoint ${String(index + 1)}`;
    const id = `schedule-${String(index + 1)}`;
    return [
      {
        id,
        index,
        actor: `Contender ${String(contender + 1)}`,
        label: checkpoint,
        kind: 'checkpoint' as const,
        detail: 'Checkpoint released in the recorded schedule',
        meaningful: true,
        stateStatus: 'not-observed' as const,
        stateChanges: [],
        ...(sources.get(id)
          ? { source: sources.get(id) }
          : {}),
      },
    ];
  });
  return {
    status:
      evidence.complete === true
        ? 'recorded-complete'
        : 'recorded-incomplete',
    events,
  };
};

const raceVisual = (
  receipt: Receipt,
  metadata: VisualEvidenceMetadata | undefined,
): RaceVisualView => {
  const history = receipt.history.filter(isRecord);
  const sources = sourceByEvent(metadata?.sourceLocations ?? []);
  const schedule = scheduleEvents(history, sources);
  const ordinary = history.filter(
    entry => entry.type !== 'race-schedule',
  );
  const scheduleEventsToShow = ordinary.some(
    entry => entry.type === 'checkpoint',
  )
    ? []
    : schedule.events;
  const usedIds = new Set(
    scheduleEventsToShow.map(event => event.id),
  );
  const uniqueId = (candidate: string): string => {
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
    let suffix = 2;
    while (usedIds.has(`${candidate}-${String(suffix)}`)) {
      suffix += 1;
    }
    const output = `${candidate}-${String(suffix)}`;
    usedIds.add(output);
    return output;
  };
  const ordinaryEvents: RaceEventView[] = ordinary.map(
    (entry, offset) => {
      const rawId = entry.id;
      const requestedId =
        typeof rawId === 'string' && rawId.trim()
          ? rawId
          : `history-${String(offset + 1)}`;
      const id = uniqueId(requestedId);
      const type =
        entry.type === 'contender'
          ? 'outcome'
          : entry.type === 'checkpoint'
            ? 'checkpoint'
            : 'event';
      const explicitTransition =
        metadata?.stateTransitions?.find(
          transition => transition.eventId === id,
        );
      const stateChanges = explicitTransition
        ? transitionChanges(
            explicitTransition.before,
            explicitTransition.after,
          )
        : recordedTransition(entry);
      const stateStatus =
        explicitTransition !== undefined ||
        Object.hasOwn(entry, 'before') ||
        Object.hasOwn(entry, 'after') ||
        Object.hasOwn(entry, 'stateBefore') ||
        Object.hasOwn(entry, 'stateAfter')
          ? ('recorded' as const)
          : ('not-observed' as const);
      const source =
        sources.get(requestedId) ??
        recordedSource(entry, id);
      return {
        id,
        index: scheduleEventsToShow.length + offset,
        actor: entryActor(entry),
        label: historyLabel(
          entry,
          `Recorded event ${String(offset + 1)}`,
        ),
        kind: type,
        meaningful:
          typeof entry.meaningful === 'boolean'
            ? entry.meaningful
            : [
                'checkpoint',
                'state',
                'provider-call',
                'response',
                'contender',
                'probe',
              ].includes(String(entry.type)),
        ...(eventDetail(entry)
          ? { detail: eventDetail(entry) }
          : {}),
        stateChanges,
        stateStatus,
        ...(source ? { source } : {}),
      };
    },
  );
  const recorded = [
    ...scheduleEventsToShow,
    ...ordinaryEvents,
  ];
  const maximumRecorded = 5_000;
  const shown = recorded.slice(0, maximumRecorded);
  const violation: RaceEventView = {
    id: 'verdict',
    index: shown.length,
    actor: 'RuleReplay',
    label: 'Violation recorded',
    kind: 'violation',
    detail: receipt.error.message,
    meaningful: true,
    stateStatus: 'not-observed',
    stateChanges: [],
  };
  const events = [...shown, violation];
  const lanes = [
    ...new Set(events.map(event => event.actor)),
  ];
  return {
    kind: 'race',
    lanes,
    events,
    totalEvents: recorded.length + 1,
    hiddenEvents: shown.filter(event => !event.meaningful).length,
    truncatedEvents: recorded.length - shown.length,
    scheduleStatus: schedule.status,
    textAlternative: [
      ...events.map(
        (event, index) =>
          `${String(index + 1)}. ${event.actor}: ${event.label}${
            event.detail ? ` — ${event.detail}` : ''
          }.`,
      ),
      ...(recorded.length > shown.length
        ? [
            `${String(recorded.length - shown.length)} additional recorded events are summarized.`,
          ]
        : []),
    ].join(' '),
  };
};

export const createLawVisual = (
  receipt: Receipt,
  metadata?: VisualEvidenceMetadata,
): LawVisualView => {
  switch (receipt.lawKind) {
    case 'invariant':
      return invariantVisual(receipt);
    case 'metamorph':
      return metamorphVisual(receipt);
    case 'parity':
      return parityVisual(receipt);
    case 'atomic':
      return atomicVisual(receipt);
    case 'race':
      return raceVisual(receipt, metadata);
  }
};

export const visualActors = (
  visual: LawVisualView,
): readonly string[] => {
  switch (visual.kind) {
    case 'invariant':
      return ['Law execution'];
    case 'metamorph':
      return ['Original execution', 'Transformed execution'];
    case 'parity':
      return visual.authorities.map(authority => authority.label);
    case 'atomic':
      return [
        'Application operation',
        visual.failpoint,
      ];
    case 'race':
      return visual.lanes.filter(lane => lane !== 'RuleReplay');
  }
};

export const visualOrdering = (
  visual: LawVisualView,
): readonly string[] => {
  switch (visual.kind) {
    case 'invariant':
      return ['Generate the minimal world', 'Observe the invariant'];
    case 'metamorph':
      return [
        'Observe the original world',
        ...visual.transformations.map(
          transformation => `Apply ${transformation}`,
        ),
        'Observe the transformed result',
      ];
    case 'parity':
      return visual.authorities.map(
        authority => `Observe ${authority.label}`,
      );
    case 'atomic':
      return visual.probes.map(
        probe =>
          `${probe.reached ? 'Reach' : 'Miss'} ${probe.failpoint}`,
      );
    case 'race':
      return visual.events
        .filter(event => event.kind !== 'violation')
        .slice(0, 12)
        .map(event => `${event.actor}: ${event.label}`);
  }
};
