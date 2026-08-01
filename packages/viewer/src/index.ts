import { createHash } from 'node:crypto';
import type {
  AtomicVisualView,
  ComplexityMeasure,
  FindingViewModel,
  LawVisualView,
  MetamorphVisualView,
  ParityVisualView,
  ProjectViewModel,
  RaceEventView,
  RaceVisualView,
} from '@rulereplay/view-model';
import {
  VIEWER_SCRIPT,
  VIEWER_STYLES,
} from './assets.js';

export interface RenderFindingOptions {
  readonly title?: string;
  readonly mode?: 'local' | 'static';
  readonly sourceAction?: {
    readonly endpoint: string;
    readonly token: string;
  };
  readonly backHref?: string;
}

export interface RenderProjectOptions {
  readonly title?: string;
  readonly mode?: 'local' | 'static';
  readonly findingHref?: (
    findingId: string,
  ) => string;
}

const hashSource = (source: string): string =>
  createHash('sha256')
    .update(source)
    .digest('base64');

const STYLE_HASH = hashSource(VIEWER_STYLES);
const SCRIPT_HASH = hashSource(VIEWER_SCRIPT);
const ASSET_NONCE = hashSource(
  `${STYLE_HASH}:${SCRIPT_HASH}`,
);
const VIEWER_ICON = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#5b4bdb"/><path d="M8 8h8.2c4.4 0 7 2.2 7 6 0 2.8-1.3 4.7-3.8 5.5L24 24h-5l-4-4H13v4H8V8zm5 4v4h3c1.5 0 2.2-.7 2.2-2s-.7-2-2.2-2h-3z" fill="white"/></svg>',
).toString('base64')}`;

export const viewerContentSecurityPolicy = (
  options: { readonly local?: boolean } = {},
): string =>
  [
    "default-src 'none'",
    `style-src 'sha256-${STYLE_HASH}' 'nonce-${ASSET_NONCE}'`,
    `script-src 'sha256-${SCRIPT_HASH}' 'nonce-${ASSET_NONCE}'`,
    "img-src data:",
    "font-src 'none'",
    options.local
      ? "connect-src 'self'"
      : "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

const viewerMetaContentSecurityPolicy = (
  options: { readonly local?: boolean } = {},
): string =>
  viewerContentSecurityPolicy(options)
    .split('; ')
    .filter(
      directive =>
        !directive.startsWith('frame-ancestors '),
    )
    .join('; ');

const escapeHtml = (value: unknown): string =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const displayValue = (value: unknown): string => {
  if (value === undefined) return 'Not recorded';
  if (value === null) return 'null';
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  const references = new WeakMap<object, number>();
  let nextReference = 1;
  const rendered = JSON.stringify(
    value,
    (_key, item: unknown) => {
      if (typeof item === 'bigint') return `${String(item)}n`;
      if (item instanceof Error) {
        return {
          name: item.name,
          message: item.message,
          ...(item.stack ? { stack: item.stack } : {}),
        };
      }
      if (item === null || typeof item !== 'object') return item;
      const reference = references.get(item);
      if (reference !== undefined) {
        return `[Reference ${String(reference)}]`;
      }
      references.set(item, nextReference);
      nextReference += 1;
      return item;
    },
    2,
  );
  return rendered ?? String(value);
};

const codeValue = (value: unknown): string =>
  `<pre>${escapeHtml(displayValue(value))}</pre>`;

const stableKey = (value: unknown): string => {
  try {
    const rendered = JSON.stringify(
      value,
      (_key, item: unknown) => {
        if (typeof item === 'bigint') return `${String(item)}n`;
        if (
          item !== null &&
          typeof item === 'object' &&
          !Array.isArray(item)
        ) {
          return Object.fromEntries(
            Object.entries(item as Record<string, unknown>).sort(
              ([left], [right]) =>
                left < right ? -1 : left > right ? 1 : 0,
            ),
          );
        }
        return item;
      },
    );
    return rendered ?? 'undefined';
  } catch {
    return String(value);
  }
};

const flattenObservation = (
  value: unknown,
  prefix: string,
  out: Map<string, unknown>,
  depth: number,
): void => {
  if (
    depth < 3 &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    const entries = Object.entries(
      value as Record<string, unknown>,
    );
    if (entries.length > 0 && entries.length <= 40) {
      for (const [key, item] of entries) {
        flattenObservation(
          item,
          prefix === '' ? key : `${prefix}.${key}`,
          out,
          depth + 1,
        );
      }
      return;
    }
  }
  out.set(prefix === '' ? '(value)' : prefix, value);
};

const badge = (
  label: string,
  tone: 'danger' | 'success' | 'warning' | 'accent' | 'neutral',
): string =>
  `<span class="badge ${tone === 'neutral' ? '' : tone}">${escapeHtml(label)}</span>`;

const integrityTone = (
  status: FindingViewModel['integrity']['status'],
): 'danger' | 'success' | 'warning' | 'neutral' => {
  if (status === 'verified' || status === 'bundle-matched') {
    return 'success';
  }
  if (status === 'failed') return 'danger';
  if (status === 'incomplete') return 'warning';
  return 'neutral';
};

const replayTone = (
  status: FindingViewModel['replay']['status'],
): 'danger' | 'success' | 'warning' | 'neutral' => {
  if (status === 'passed-after-repair') return 'success';
  if (status === 'reproduced') return 'danger';
  if (status === 'failed-differently') return 'danger';
  if (status === 'environment-mismatch') return 'warning';
  if (status === 'receipt-modified') return 'danger';
  if (status === 'invalid-evidence') return 'warning';
  return 'neutral';
};

const diffRows = (
  differences: MetamorphVisualView['differences'],
): string => {
  if (differences.length === 0) {
    return '<p class="missing-note">No structured field difference is available.</p>';
  }
  return `<table class="data-table">
    <thead><tr><th>Path</th><th>Before</th><th>After</th><th>Change</th></tr></thead>
    <tbody>${differences
      .slice(0, 100)
      .map(
        difference => `<tr>
          <td><code>${escapeHtml(difference.path)}</code></td>
          <td>${codeValue(difference.before)}</td>
          <td>${codeValue(difference.after)}</td>
          <td>${escapeHtml(difference.kind)}</td>
        </tr>`,
      )
      .join('')}</tbody>
  </table>`;
};

const invariantView = (
  visual: Extract<LawVisualView, { kind: 'invariant' }>,
): string => `
  <div class="boundary-view" aria-label="${escapeHtml(visual.textAlternative)}">
    <div class="boundary-panel">
      <span class="kicker">Required boundary</span>
      <p>${escapeHtml(visual.required)}</p>
    </div>
    <div class="boundary-divider" aria-hidden="true">≠</div>
    <div class="boundary-panel failed">
      <span class="kicker">Observed counterexample</span>
      <div class="code-panel">${codeValue(visual.observed)}</div>
    </div>
  </div>`;

const metamorphView = (
  visual: MetamorphVisualView,
): string => `
  <div class="transform-grid world-transform" aria-label="Original and transformed generated worlds">
    <div class="boundary-panel">
      <span class="kicker">Original world</span>
      <div class="code-panel">${codeValue(visual.originalWorld)}</div>
    </div>
    <div class="transform-arrow">
      <div>
        ${visual.transformations.length > 0
          ? visual.transformations
              .map(item => escapeHtml(item))
              .join('<br>')
          : 'Transformation name unavailable'}
        <span aria-hidden="true">→</span>
      </div>
    </div>
    <div class="boundary-panel ${
      visual.changedWorldStatus === 'recorded'
        ? ''
        : 'failed'
    }">
      <span class="kicker">Changed world</span>
      ${
        visual.changedWorldStatus === 'recorded'
          ? `<div class="code-panel">${codeValue(visual.changedWorld)}</div>`
          : '<p class="missing-note">The transformed world was not recorded by this receipt schema.</p>'
      }
    </div>
  </div>
  <div class="transform-grid" aria-label="${escapeHtml(visual.textAlternative)}">
    <div class="boundary-panel">
      <span class="kicker">Original observation</span>
      <div class="code-panel">${codeValue(visual.before)}</div>
    </div>
    <div class="transform-arrow">
      <div>
        ${visual.transformations.length > 0
          ? visual.transformations
              .map(item => escapeHtml(item))
              .join('<br>')
          : 'Transformation name unavailable'}
        <span aria-hidden="true">→</span>
      </div>
    </div>
    <div class="boundary-panel failed">
      <span class="kicker">Changed observation</span>
      <div class="code-panel">${codeValue(visual.after)}</div>
    </div>
  </div>
  <div class="stack-gap-lg">
    <h3>Meaningful differences</h3>
    ${diffRows(visual.differences)}
  </div>`;

const parityGroupClass = (index: number): string =>
  index < 3 ? ` group-${String(index + 1)}` : '';

const parityMatrixCell = (
  present: boolean,
  value: unknown,
): string => {
  if (!present) {
    return '<td><code class="mono">not present</code></td>';
  }
  const rendered = displayValue(value);
  return rendered.includes('\n')
    ? `<td><pre>${escapeHtml(rendered)}</pre></td>`
    : `<td><code>${escapeHtml(rendered)}</code></td>`;
};

const parityMatrix = (
  visual: ParityVisualView,
): string | null => {
  if (
    visual.groups.length < 2 ||
    visual.groups.length > 3
  ) {
    return null;
  }
  const representatives = visual.groups.map(group =>
    visual.authorities.find(
      authority => authority.group === group.id,
    ),
  );
  if (
    representatives.some(
      representative => representative === undefined,
    )
  ) {
    return null;
  }
  const flats = representatives.map(representative => {
    const out = new Map<string, unknown>();
    flattenObservation(
      representative?.observation,
      '',
      out,
      0,
    );
    return out;
  });
  const paths: string[] = [];
  for (const flat of flats) {
    for (const path of flat.keys()) {
      if (!paths.includes(path)) paths.push(path);
    }
  }
  if (paths.length === 0 || paths.length > 80) return null;
  const rows = paths.map(path => {
    const present = flats.map(flat => flat.has(path));
    const keys = flats.map((flat, index) =>
      present[index]
        ? `v:${stableKey(flat.get(path))}`
        : 'missing',
    );
    return {
      path,
      differs: new Set(keys).size > 1,
      cells: flats.map((flat, index) => ({
        present: present[index] === true,
        value: flat.get(path),
      })),
    };
  });
  const differing = rows.filter(row => row.differs);
  if (differing.length === 0) return null;
  const matching = rows.filter(row => !row.differs);
  const collapseMatching = matching.length > 8;
  const columnCount = visual.groups.length + 2;
  const renderRow = (
    row: (typeof rows)[number],
  ): string => `<tr class="${
    row.differs ? 'matrix-diff' : 'matrix-match'
  }"${
    !row.differs && collapseMatching
      ? ' data-matrix-match hidden'
      : ''
  }>
    <td class="matrix-field">${escapeHtml(row.path)}</td>
    ${row.cells
      .map(cell => parityMatrixCell(cell.present, cell.value))
      .join('')}
    <td><span class="matrix-flag${row.differs ? '' : ' match'}">${
      row.differs ? 'differs' : 'match'
    }</span></td>
  </tr>`;
  return `<div class="matrix-wrap">
    <table class="parity-matrix" aria-label="Field-by-field comparison across agreement groups">
      <thead><tr>
        <th scope="col">Field</th>
        ${visual.groups
          .map(
            (group, index) => `<th scope="col">
              <span class="matrix-group-head"><span class="group-dot${parityGroupClass(index)}" aria-hidden="true"></span>${escapeHtml(group.label)}</span>
              <span class="matrix-group-sub">${group.authorities
                .map(name =>
                  escapeHtml(
                    visual.authorities.find(
                      authority => authority.name === name,
                    )?.label ?? name,
                  ),
                )
                .join(', ')}</span>
            </th>`,
          )
          .join('')}
        <th scope="col"><span class="sr-only">Comparison</span></th>
      </tr></thead>
      <tbody>
        ${differing.map(renderRow).join('')}
        ${
          collapseMatching
            ? `<tr class="matrix-toggle-row"><td colspan="${String(columnCount)}"><button type="button" class="matrix-toggle" data-matrix-toggle aria-expanded="false" data-label-show="Show ${String(matching.length)} matching fields" data-label-hide="Hide matching fields">Show ${String(matching.length)} matching fields</button></td></tr>`
            : ''
        }
        ${matching.map(renderRow).join('')}
      </tbody>
    </table>
  </div>`;
};

const parityView = (
  visual: ParityVisualView,
): string => {
  const total = visual.authorities.length;
  const authorityLabel = (name: string): string =>
    visual.authorities.find(
      authority => authority.name === name,
    )?.label ?? name;
  const diagram = `<div class="parity-groups" role="img" aria-label="${escapeHtml(visual.textAlternative)}">${visual.groups
    .map(
      (group, index) => `<div class="group-card${parityGroupClass(index)}">
        <div class="group-title"><span class="group-dot${parityGroupClass(index)}" aria-hidden="true"></span>${escapeHtml(group.label)}</div>
        <p class="group-count">${String(group.authorities.length)} of ${String(total)} ${total === 1 ? 'authority' : 'authorities'} ${group.authorities.length === 1 ? 'reports this observation' : 'agree'}</p>
        <div class="group-chips">${group.authorities
          .map(
            name =>
              `<span class="authority-chip">${escapeHtml(authorityLabel(name))}</span>`,
          )
          .join('')}</div>
      </div>`,
    )
    .join('<div class="group-vs" aria-hidden="true">≠</div>')}</div>`;
  const matrix = parityMatrix(visual);
  return `${diagram}
  ${
    matrix ??
    `<div class="stack-gap-lg">
      <h3>Structured disagreement</h3>
      ${diffRows(visual.differences)}
    </div>`
  }
  <details class="evidence stack-gap-lg">
    <summary><span>Canonical observations (${String(total)} ${total === 1 ? 'authority' : 'authorities'})</span></summary>
    <div class="evidence-body">
      <table class="data-table stack-gap-md" aria-label="Authority observations">
        <thead><tr><th>Authority</th><th>Canonical observation</th><th>Agreement group</th></tr></thead>
        <tbody>${visual.authorities
          .map(authority => {
            const groupIndex = visual.groups.findIndex(
              candidate => candidate.id === authority.group,
            );
            const group = visual.groups[groupIndex];
            return `<tr>
              <td><strong>${escapeHtml(authority.label)}</strong></td>
              <td>${codeValue(authority.observation)}</td>
              <td><span class="group-chip"><span class="group-dot${parityGroupClass(groupIndex)}" aria-hidden="true"></span>${escapeHtml(group?.label ?? 'Ungrouped')}</span></td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>
  </details>
  ${
    visual.normalisationStatus === 'recorded'
      ? `<div class="two-column stack-gap-md">
          <div class="notice"><strong>Normalised before comparison</strong><ul>${visual.normalisedPaths
            .map(
              path =>
                `<li><code>${escapeHtml(path)}</code></li>`,
            )
            .join('') || '<li>None recorded</li>'}</ul></div>
          <div class="notice"><strong>Intentionally omitted from meaning</strong><ul>${visual.omittedPaths
            .map(
              path =>
                `<li><code>${escapeHtml(path)}</code></li>`,
            )
            .join('') || '<li>None recorded</li>'}</ul></div>
        </div>`
      : '<p class="matrix-footnote">This receipt does not record separate normalised-field or intentionally omitted-field descriptors. Only the canonical observations used by the law are shown.</p>'
  }`;
};

const atomicView = (
  visual: AtomicVisualView,
): string => `
  <div class="timeline-meta">
    ${badge(`Injected failure: ${visual.failpoint}`, 'accent')}
    ${badge(
      `${String(visual.probes.filter(probe => probe.reached).length)} probe(s) reached`,
      'neutral',
    )}
  </div>
  ${
    visual.effects.length === 0
      ? '<p class="missing-note">No effect paths could be derived from the recorded initial and successful observations.</p>'
      : `<table class="data-table" aria-label="Atomic effect commit map">
        <thead><tr><th>Effect</th><th>Initial</th><th>Successful</th><th>At failure</th><th>State</th></tr></thead>
        <tbody>${visual.effects
          .map(
            effect => `<tr>
              <td><code>${escapeHtml(effect.path)}</code></td>
              <td>${codeValue(effect.initial)}</td>
              <td>${codeValue(effect.success)}</td>
              <td>${codeValue(effect.failed)}</td>
              <td><span class="state ${escapeHtml(effect.state)}">${escapeHtml(effect.state)}</span></td>
            </tr>`,
          )
          .join('')}</tbody>
      </table>`
  }
  <div class="stack-gap-lg">
    <h3>Production probe sequence</h3>
    <ol class="ordered-proof">${visual.probes
      .map(
        probe => `<li><strong>${escapeHtml(probe.failpoint)}</strong> — ${
          probe.reached ? 'reached' : 'not reached'
        }; outcome ${escapeHtml(probe.outcome)}</li>`,
      )
      .join('')}</ol>
  </div>
  ${
    visual.providerOutcomes.length > 0
      ? `<div class="stack-gap-lg">
          <h3>Recorded provider outcomes</h3>
          <table class="data-table">
            <thead><tr><th>Attempt</th><th>Classification</th><th>Recorded detail</th></tr></thead>
            <tbody>${visual.providerOutcomes
              .map(
                outcome => `<tr>
                  <td><code>${escapeHtml(outcome.attemptId)}</code></td>
                  <td>${badge(
                    outcome.status === 'ambiguous'
                      ? 'Ambiguous'
                      : outcome.status,
                    outcome.status === 'accepted'
                      ? 'success'
                      : outcome.status === 'rejected'
                        ? 'danger'
                        : 'warning',
                  )}</td>
                  <td>${escapeHtml(outcome.detail)}</td>
                </tr>`,
              )
              .join('')}</tbody>
          </table>
        </div>`
      : ''
  }`;

const sourceText = (
  event: RaceEventView,
  options: RenderFindingOptions,
): string => {
  if (!event.source) return '';
  const line =
    event.source.line === undefined
      ? ''
      : `:${String(event.source.line)}${
          event.source.column === undefined
            ? ''
            : `:${String(event.source.column)}`
        }`;
  return `<div class="event-source"><p><span class="kicker">Source</span><code>${escapeHtml(
    `${event.source.file}${line}`,
  )}</code>${
    event.source.symbol
      ? ` · ${escapeHtml(event.source.symbol)}`
      : ''
  }</p>${
    options.mode === 'local' && options.sourceAction
      ? `<button class="button" type="button" data-open-source="${escapeHtml(
          event.id,
        )}">Open source location</button>`
      : `<button class="copy-button" type="button" data-copy-text="${escapeHtml(
          `${event.source.file}${line}`,
        )}">Copy source location</button>`
  }</div>`;
};

const eventPanel = (
  event: RaceEventView,
  options: RenderFindingOptions,
): string => `
  <div class="event-details" data-event-panel="${escapeHtml(event.id)}" ${
    event.index === 0 ? '' : 'hidden'
  }>
    <span class="kicker">Event ${String(event.index + 1)}</span>
    <p>${escapeHtml(event.detail ?? 'No additional event detail was recorded.')}</p>
    ${
      event.stateChanges.length > 0
        ? `<div data-state-details><h3>Changed</h3>${diffRows(event.stateChanges)}<p class="missing-note"><strong>Unchanged but relevant:</strong> unchanged values are retained in the raw before-and-after evidence. <strong>Not observed:</strong> state outside that recorded evidence is not inferred.</p></div>`
        : event.stateStatus === 'recorded'
          ? '<div data-state-details class="notice"><strong>Unchanged but relevant.</strong> Before-and-after state was recorded and no changed fields were found. State outside those observations remains <strong>not observed</strong>.</div>'
          : '<p class="missing-note"><strong>Not observed.</strong> No before-and-after state was recorded for this event; absent data is not presented as null.</p>'
    }
    ${sourceText(event, options)}
  </div>`;

const raceView = (
  visual: RaceVisualView,
  options: RenderFindingOptions,
): string => `
  <div class="timeline-meta">
    ${badge(
      visual.scheduleStatus === 'recorded-complete'
        ? 'Exact schedule recorded'
        : visual.scheduleStatus === 'recorded-incomplete'
          ? 'Schedule incomplete'
          : 'No checkpoint schedule',
      visual.scheduleStatus === 'recorded-complete'
        ? 'success'
        : 'warning',
    )}
    ${badge(
      `${String(visual.totalEvents)} event${visual.totalEvents === 1 ? '' : 's'}`,
      'neutral',
    )}
    ${visual.hiddenEvents > 0
      ? badge(`${String(visual.hiddenEvents)} summarized`, 'warning')
      : ''}
    ${visual.truncatedEvents > 0
      ? badge(
          `${String(visual.truncatedEvents)} available in raw history`,
          'warning',
        )
      : ''}
  </div>
  <div class="timeline-controls" aria-label="Replay controls">
    <button class="button" type="button" data-event-previous>Previous event</button>
    <button class="button" type="button" data-event-next>Next event</button>
    <button class="button primary" type="button" data-event-play>Play</button>
    <button class="button" type="button" data-event-reset>Reset</button>
    <label class="control-check"><input type="checkbox" data-meaningful-only checked> Show only meaningful events</label>
    <label class="control-check"><input type="checkbox" data-show-state checked> Show state changes</label>
  </div>
  <p class="timeline-progress" aria-live="polite" data-event-status>Selected event 1</p>
  <ol class="timeline" aria-label="Chronological race replay">
    ${visual.events
      .map(
        (event, index) => `<li data-timeline-item data-meaningful="${String(
          event.meaningful,
        )}">
          <button
            class="timeline-event ${event.kind === 'violation' ? 'violation' : ''}"
            type="button"
            data-timeline-event="${escapeHtml(event.id)}"
            data-step="${String(index + 1)}"
            aria-selected="${index === 0 ? 'true' : 'false'}"
            aria-controls="event-panel-${escapeHtml(event.id)}"
          >
            <span class="event-actor">${escapeHtml(event.actor)}</span>
            <span class="event-label">${escapeHtml(event.label)}</span>
            <span class="event-kind">${escapeHtml(event.kind)}</span>
          </button>
          <div id="event-panel-${escapeHtml(event.id)}">
            ${eventPanel(event, options)}
          </div>
        </li>`,
      )
      .join('')}
  </ol>
  ${
    visual.hiddenEvents > 0
      ? `<p class="missing-note">${String(visual.hiddenEvents)} incidental recorded events are hidden by default. Clear “Show only meaningful events” to inspect them.</p>`
      : ''
  }
  ${
    visual.truncatedEvents > 0
      ? `<p class="missing-note">${String(
          visual.totalEvents,
        )} events were recorded. The interactive timeline renders the first ${String(
          visual.events.length - 1,
        )} plus the verdict; ${String(
          visual.truncatedEvents,
        )} additional events remain available in raw history evidence.</p>`
      : ''
  }`;

const renderPrimaryVisual = (
  visual: LawVisualView,
  options: RenderFindingOptions,
): string => {
  switch (visual.kind) {
    case 'invariant':
      return invariantView(visual);
    case 'metamorph':
      return metamorphView(visual);
    case 'parity':
      return parityView(visual);
    case 'atomic':
      return atomicView(visual);
    case 'race':
      return raceView(visual, options);
  }
};

const complexityParts = (
  complexity: ComplexityMeasure,
): readonly string[] => {
  const domain = Object.entries(complexity.domain).map(
    ([label, count]) => `${String(count)} ${label}`,
  );
  if (domain.length > 0) return domain;
  return [
    `${String(complexity.collectionItems)} collection items`,
    `${String(complexity.objectNodes)} object nodes`,
    `${String(complexity.serializedBytes)} bytes`,
  ];
};

const shrinkDetailsBlocks = (
  shrink: FindingViewModel['shrinking'],
): string => `${
  shrink.removed.length > 0
    ? `<details class="evidence stack-gap-lg">
      <summary>Removed or simplified during shrinking <span class="badge">${String(shrink.removed.length)} changes</span></summary>
      <div class="evidence-body">
        <table class="data-table">
          <thead><tr><th>Path</th><th>Change</th><th>Recorded value</th></tr></thead>
          <tbody>${shrink.removed
            .slice(0, 100)
            .map(
              item => `<tr><td><code>${escapeHtml(item.path)}</code></td><td>${escapeHtml(item.kind)}</td><td>${codeValue(item.value)}</td></tr>`,
            )
            .join('')}</tbody>
        </table>
      </div>
    </details>`
    : ''
}
${
  shrink.attemptHistory.length > 0
    ? `<details class="evidence stack-gap-sm">
      <summary>Show all shrink attempts <span class="badge">${String(
        shrink.attemptHistory.length,
      )} candidates</span></summary>
      <div class="evidence-body">
        <p class="evidence-note">Rejected candidates are hidden by default. They remain inspectable here so a passing or differently failing reduction is never presented as part of the accepted proof.</p>
        <table class="data-table">
          <thead><tr><th>#</th><th>Decision</th><th>Reason</th><th>Candidate world</th></tr></thead>
          <tbody>${shrink.attemptHistory
            .map(
              attempt => `<tr>
                <td>${String(attempt.index)}</td>
                <td>${badge(
                  attempt.label,
                  attempt.outcome === 'accepted'
                    ? 'success'
                    : attempt.outcome === 'different-failure'
                      ? 'warning'
                      : 'neutral',
                )}</td>
                <td>${escapeHtml(attempt.detail)}${
                  attempt.failureIdentity
                    ? `<span class="table-subtitle mono">${escapeHtml(
                        `${attempt.failureIdentity.relation} · ${attempt.failureIdentity.classification} · ${attempt.failureIdentity.paths.join(', ')}`,
                      )}</span>`
                    : ''
                }</td>
                <td>${codeValue(attempt.world)}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>
      </div>
    </details>`
    : ''
}`;

const shrinkSection = (model: FindingViewModel): string => {
  const shrink = model.shrinking;
  const trivial =
    shrink.accepted === 0 &&
    (shrink.attempts === undefined ||
      shrink.attempts === 0) &&
    shrink.steps.length <= 1 &&
    shrink.removed.length === 0 &&
    shrink.attemptHistory.length === 0;
  if (trivial) {
    return `<section class="section" aria-labelledby="shrinking-title">
      <div class="section-heading">
        <div>
          <h2 id="shrinking-title">Shrinking</h2>
        </div>
        ${badge(
          shrink.complete ? 'Nothing to remove' : 'Legacy summary',
          shrink.complete ? 'neutral' : 'warning',
        )}
      </div>
      <div class="shrink-quiet">
        <span>The recorded failing world is already the smallest retained case — no accepted reductions.</span>
        <span class="complexity-line">${complexityParts(shrink.minimal)
          .map(escapeHtml)
          .join(' · ')}</span>
      </div>
      ${
        shrink.identity.status === 'recorded'
          ? `<p class="matrix-footnote">Failure identity recorded. ${escapeHtml(shrink.identity.message)}</p>`
          : ''
      }
    </section>`;
  }
  return `<section class="section" aria-labelledby="shrinking-title">
    <div class="section-heading">
      <div>
        <h2 id="shrinking-title">Shrinking</h2>
        <p class="section-intro">The accepted path from the original failure to the retained counterexample.</p>
      </div>
      ${badge(
        shrink.complete ? 'Complete chain' : 'Legacy summary',
        shrink.complete ? 'success' : 'warning',
      )}
    </div>
    <div class="shrink-summary">
      <div class="metric"><strong>${String(shrink.accepted)}</strong><span>accepted reductions</span></div>
      <div class="metric"><strong>${shrink.attempts === undefined ? '—' : String(shrink.attempts)}</strong><span>candidates tried</span></div>
      <div class="metric"><strong>${shrink.durationMs === undefined ? '—' : `${shrink.durationMs.toFixed(1)} ms`}</strong><span>shrink duration</span></div>
      <div class="metric"><strong>${String(shrink.steps.length)}</strong><span>retained proof stages</span></div>
    </div>
    <div class="two-column">
      <div>
        <h3>Accepted shrink ladder</h3>
        <ol class="shrink-ladder">${shrink.steps
          .map(
            step => `<li class="shrink-step">
              <div>
                <div class="step-title">${escapeHtml(step.label)}</div>
                <div class="step-path">${escapeHtml(step.path ?? 'path unavailable')}</div>
              </div>
              <div>
                <div class="shrink-detail">${escapeHtml(step.summary)}</div>
                <div class="complexity-line">${complexityParts(
                  step.complexity,
                )
                  .map(escapeHtml)
                  .join(' · ')}</div>
              </div>
            </li>`,
          )
          .join('')}</ol>
      </div>
      <div>
        <h3>Original → minimal</h3>
        <table class="data-table">
          <thead><tr><th>Measure</th><th>Original</th><th>Minimal</th></tr></thead>
          <tbody>
            <tr><td>Serialized bytes</td><td>${String(shrink.original.serializedBytes)}</td><td>${String(shrink.minimal.serializedBytes)}</td></tr>
            <tr><td>Object nodes</td><td>${String(shrink.original.objectNodes)}</td><td>${String(shrink.minimal.objectNodes)}</td></tr>
            <tr><td>Collection items</td><td>${String(shrink.original.collectionItems)}</td><td>${String(shrink.minimal.collectionItems)}</td></tr>
            <tr><td>Actions</td><td>${String(shrink.original.actionCount)}</td><td>${String(shrink.minimal.actionCount)}</td></tr>
            <tr><td>Contenders</td><td>${String(shrink.original.contenderCount)}</td><td>${String(shrink.minimal.contenderCount)}</td></tr>
          </tbody>
        </table>
        <div class="${shrink.identity.status === 'recorded' ? 'notice' : 'missing-note'} stack-gap-md">
          <strong>${shrink.identity.status === 'recorded' ? 'Failure identity recorded.' : 'Failure identity unavailable.'}</strong>
          ${escapeHtml(shrink.identity.message)}
          ${
            shrink.identity.status === 'recorded'
              ? `<div class="mono">${escapeHtml(
                  `${shrink.identity.value.relation} · ${shrink.identity.value.classification}`,
                )}</div>`
              : ''
          }
        </div>
      </div>
    </div>
    ${shrinkDetailsBlocks(shrink)}
  </section>`;
};

const replayRepairSection = (
  model: FindingViewModel,
): string => {
  const repair = model.repair;
  const tone =
    repair.status === 'fixed'
      ? 'success'
      : repair.status === 'reproduced'
        ? 'danger'
        : repair.status === 'failed-differently'
          ? 'warning'
          : 'neutral';
  const command = model.evidence.replayCommand;
  return `<section class="section" aria-labelledby="replay-title">
    <div class="section-heading">
      <div>
        <span class="kicker">Exact receipt replay</span>
        <h2 id="replay-title">Replay &amp; repair verification</h2>
        <p class="section-intro">${escapeHtml(model.replay.detail)}</p>
      </div>
      <div class="heading-badges">
        ${badge(model.replay.label, replayTone(model.replay.status))}
        ${repair.status === 'unavailable' ? '' : badge(repair.label, tone)}
      </div>
    </div>
    ${model.replay.environmentDifferences
      .map(
        difference =>
          `<p class="notice stack-gap-sm">${escapeHtml(difference)}</p>`,
      )
      .join('')}
    ${
      repair.status === 'unavailable'
        ? `<div class="callout">
            <span>No repair comparison yet — replay this receipt to compare current behaviour against the recorded contradiction.</span>
            <code>${escapeHtml(command)}</code>
            <button class="copy-button" type="button" data-copy-target="replay-command">Copy command</button>
          </div>`
        : `<div class="two-column repair-observations">
            <div class="boundary-panel">
              <span class="kicker">Original failing observation</span>
              <div class="code-panel">${codeValue(repair.originalObservation)}</div>
              ${
                repair.originalError
                  ? `<p class="repair-error">${escapeHtml(repair.originalError)}</p>`
                  : ''
              }
            </div>
            <div class="boundary-panel ${
              repair.status === 'fixed'
                ? 'repaired'
                : 'failed'
            }">
              <span class="kicker">Current replay observation</span>
              <div class="code-panel">${codeValue(repair.currentObservation)}</div>
              ${
                repair.currentError
                  ? `<p class="repair-error">${escapeHtml(repair.currentError)}</p>`
                  : '<p class="repair-pass">The law completed without the original contradiction.</p>'
              }
            </div>
          </div>
          <div class="repair-diff">
            <h3>Observation comparison</h3>
            ${diffRows(repair.differences)}
          </div>
          <ul class="metadata-list stack-gap-md">
            <li><span>Command</span><code>${escapeHtml(command)}</code><button class="copy-button" type="button" data-copy-target="replay-command">Copy</button></li>
            <li><span>Replayed at</span><code>${escapeHtml(model.replay.replayedAt ?? 'Not recorded')}</code></li>
          </ul>`
    }
    <pre id="replay-command" class="sr-only">${escapeHtml(command)}</pre>
  </section>`;
};

const minimalProof = (model: FindingViewModel): string => `
  <aside class="section minimal-proof" aria-labelledby="minimal-proof-title">
    <div class="section-heading">
      <div>
        <span class="kicker">Smallest retained case</span>
        <h2 id="minimal-proof-title">Minimal proof</h2>
      </div>
    </div>
    <div class="proof-block">
      <h3>World</h3>
      <ul class="fact-list">${model.minimalProof.world
        .map(
          item => `<li><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.value)}</span></li>`,
        )
        .join('')}</ul>
    </div>
    <div class="proof-block">
      <h3>Actors</h3>
      <div class="actor-chips">${
        model.minimalProof.actors.length > 0
          ? model.minimalProof.actors
              .map(
                actor =>
                  `<span class="authority-chip">${escapeHtml(actor)}</span>`,
              )
              .join('')
          : `<span class="authority-chip">Not recorded</span>`
      }</div>
    </div>
    <div class="proof-block">
      <h3>Recorded ordering</h3>
      <ol class="ordered-proof">${
        model.minimalProof.ordering.length > 0
          ? model.minimalProof.ordering
              .map(
                step => `<li>${escapeHtml(step)}</li>`,
              )
              .join('')
          : '<li>No ordered evidence recorded.</li>'
      }</ol>
    </div>
    <div class="proof-block">
      <h3>Contradiction</h3>
      <div class="contradiction">${escapeHtml(model.minimalProof.contradiction)}</div>
    </div>
    <div class="proof-actions">
      <button class="copy-button" type="button" data-copy-target="minimal-proof-markdown">Copy Markdown</button>
    </div>
    <pre id="minimal-proof-markdown" class="sr-only">${escapeHtml(model.minimalProof.markdown)}</pre>
  </aside>`;

const statusSections = (model: FindingViewModel): string => {
  const fingerprint = model.integrity.receiptFingerprint;
  const shortFingerprint =
    fingerprint.length > 14
      ? `${fingerprint.slice(0, 12)}…`
      : fingerprint;
  const recordedTiers = model.tiers.entries.filter(
    tier => tier.status !== 'not-recorded',
  );
  const unrecordedTiers = model.tiers.entries.filter(
    tier => tier.status === 'not-recorded',
  );
  return `
  <div class="status-grid">
    <section class="section" aria-labelledby="integrity-title">
      <div class="status-title">
        <h2 id="integrity-title">Integrity</h2>
        ${badge(model.integrity.label, integrityTone(model.integrity.status))}
      </div>
      <p class="status-detail">${escapeHtml(model.integrity.detail)}</p>
      <ul class="metadata-list">
        <li><span>Schema</span><code>v${String(model.integrity.receiptVersion)}</code></li>
        <li><span>Receipt hash</span><code title="${escapeHtml(fingerprint)}">${escapeHtml(shortFingerprint)}</code><button class="copy-button" type="button" data-copy-text="${escapeHtml(fingerprint)}">Copy</button></li>
        <li><span>Recorded RuleReplay</span><code>${escapeHtml(String(model.raw.environment.ruleReplayVersion ?? 'Not recorded'))}</code></li>
        <li><span>Migrated</span><code>${model.integrity.migratedInMemory ? 'In memory' : 'No'}</code></li>
        <li><span>Redaction</span><code>${escapeHtml(model.redaction.label)}</code></li>
      </ul>
    </section>
    <section class="section" aria-labelledby="tiers-title">
      <div class="status-title">
        <h2 id="tiers-title">Execution evidence</h2>
        ${badge(model.identity.tierLabel, 'accent')}
      </div>
      <p class="status-detail">${escapeHtml(model.tiers.caveat)}</p>
      ${
        model.tiers.path.length > 1
          ? `<ol class="promotion-path stack-gap-md" aria-label="Recorded promotion path">${model.tiers.path
              .map(
                tier =>
                  `<li>${escapeHtml(tier)}</li>`,
              )
              .join('')}</ol>`
          : ''
      }
      <ul class="tier-list">${recordedTiers
        .map(
          tier => {
            const status = {
              'recorded-failure': 'Recorded failure',
              'recorded-pass': 'Confirmed',
              cached: 'Cached confirmation',
              skipped: 'Not executed by policy',
              'not-recorded': 'Not recorded',
            }[tier.status];
            return `<li><strong>${escapeHtml(
              tier.label,
            )}</strong><span class="${
              tier.status === 'skipped'
                ? 'not-recorded'
                : ''
            }">${escapeHtml(status)}${
              tier.authoritative ? ' · authoritative' : ''
            }</span></li>`;
          },
        )
        .join('')}</ul>
      ${
        unrecordedTiers.length > 0
          ? `<p class="tier-muted">Not recorded: ${unrecordedTiers
              .map(tier => escapeHtml(tier.label))
              .join(', ')}</p>`
          : ''
      }
    </section>
  </div>`;
};

const evidenceSection = (
  model: FindingViewModel,
  options: RenderFindingOptions,
): string => `
  <section class="section" aria-labelledby="evidence-title">
    <div class="section-heading">
      <div>
        <h2 id="evidence-title">Evidence</h2>
        <p class="section-intro">Raw evidence remains available for verification. It is not the default explanation.</p>
      </div>
    </div>
    ${
      model.evidence.artifacts.length > 0
        ? `<div class="artifact-grid" aria-label="Attached artifacts">${model.evidence.artifacts
            .map(
              artifact => `<article class="artifact-card">
                <div class="artifact-heading"><div><strong>${escapeHtml(artifact.name)}</strong><span class="table-subtitle">${escapeHtml(artifact.type)} · ${escapeHtml(artifact.path)}</span></div>${badge(
                  artifact.status,
                  artifact.status === 'present'
                    ? 'success'
                    : artifact.status === 'modified'
                      ? 'danger'
                      : 'warning',
                )}</div>
                ${
                  artifact.dataUrl &&
                  artifact.mediaType?.startsWith('image/')
                    ? `<img src="${escapeHtml(artifact.dataUrl)}" loading="lazy" alt="${escapeHtml(`Recorded ${artifact.type}: ${artifact.name}`)}">`
                    : artifact.text
                      ? `<pre class="code-panel artifact-text">${escapeHtml(artifact.text)}</pre>`
                      : `<p class="missing-note">${escapeHtml(
                          artifact.error ??
                            'Artifact content is unavailable.',
                        )}</p>`
                }
              </article>`,
            )
            .join('')}</div>`
        : ''
    }
    <div class="evidence-list">${model.evidence.entries
      .map(
        (entry, index) => `<details class="evidence" ${
          index === 0 ? '' : ''
        }>
          <summary>
            <span>${escapeHtml(entry.label)}</span>
            ${badge(
              entry.status,
              entry.status === 'recorded'
                ? 'success'
                : entry.status === 'missing'
                  ? 'warning'
                  : entry.status === 'redacted'
                    ? 'warning'
                    : 'neutral',
            )}
          </summary>
          <div class="evidence-body">
            <p class="evidence-note">${escapeHtml(entry.summary)}</p>
            ${entry.path ? `<p class="evidence-path">${escapeHtml(entry.path)}</p>` : ''}
            ${
              entry.json
                ? `<div class="raw-wrap">
                    <button class="copy-button" type="button" data-copy-target="evidence-${escapeHtml(entry.id)}">Copy JSON</button>
                    <template data-lazy-json>
                      <pre class="code-panel raw-json" id="evidence-${escapeHtml(entry.id)}">${escapeHtml(entry.json)}</pre>
                    </template>
                  </div>`
                : ''
            }
          </div>
        </details>`,
      )
      .join('')}</div>
    ${
      model.redaction.paths.length > 0
        ? `<details class="evidence stack-gap-sm">
            <summary>Redacted paths ${badge(String(model.redaction.count), 'warning')}</summary>
            <div class="evidence-body"><ul>${model.redaction.paths
              .map(path => `<li><code>${escapeHtml(path)}</code></li>`)
              .join('')}</ul></div>
          </details>`
        : ''
    }
    ${
      model.evidence.sourceLocations.length > 0
        ? `<details class="evidence stack-gap-sm">
            <summary>Recorded source locations ${badge(
              String(
                model.evidence.sourceLocations.length,
              ),
              'neutral',
            )}</summary>
            <div class="evidence-body"><ul class="source-list">${model.evidence.sourceLocations
              .map(location => {
                const path = `${location.file}${
                  location.line === undefined
                    ? ''
                    : `:${String(location.line)}${
                        location.column === undefined
                          ? ''
                          : `:${String(location.column)}`
                      }`
                }`;
                return `<li><div><code>${escapeHtml(path)}</code><span class="table-subtitle">${escapeHtml(location.eventId)}${
                  location.symbol
                    ? ` · ${escapeHtml(location.symbol)}`
                    : ''
                }</span></div>${
                  options.mode === 'local' &&
                  options.sourceAction
                    ? `<button class="button" type="button" data-open-source="${escapeHtml(location.eventId)}">Open source</button>`
                    : `<button class="copy-button" type="button" data-copy-text="${escapeHtml(path)}">Copy</button>`
                }</li>`;
              })
              .join('')}</ul></div>
          </details>`
        : ''
    }
    <div class="share-warning"><strong>Sharing warning.</strong><span>This report contains application test evidence. Review redacted fields before sharing.</span></div>
  </section>`;

const documentTitle = (
  model: FindingViewModel,
  options: RenderFindingOptions,
): string =>
  options.title ??
  `${model.identity.findingId} · RuleReplay Viewer`;

export const renderFindingHtml = (
  model: FindingViewModel,
  options: RenderFindingOptions = {},
): string => {
  const mode = options.mode ?? 'static';
  const csp = viewerMetaContentSecurityPolicy({
    local: mode === 'local',
  });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
  <link rel="icon" type="image/svg+xml" href="${VIEWER_ICON}">
  <title>${escapeHtml(documentTitle(model, options))}</title>
  <style nonce="${ASSET_NONCE}">${VIEWER_STYLES}</style>
</head>
<body${
    options.sourceAction
      ? ` data-source-endpoint="${escapeHtml(
          options.sourceAction.endpoint,
        )}" data-source-token="${escapeHtml(
          options.sourceAction.token,
        )}"`
      : ''
  }>
  <a class="skip-link" href="#main-content">Skip to finding</a>
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-leading">
        <div class="brand"><span class="brand-mark" aria-hidden="true">RR</span> RuleReplay Viewer</div>
        ${
          options.backHref
            ? `<a class="back-link" href="${escapeHtml(options.backHref)}">← All findings</a>`
            : ''
        }
      </div>
      <div class="top-actions">
        <span class="badge ${mode === 'local' ? 'success' : ''}" data-report-mode>${mode === 'static' ? 'Static report' : 'Local only'}</span>
        ${
          mode === 'local'
            ? `<button class="button" type="button" data-download-report data-filename="${escapeHtml(model.identity.findingId)}.html">Download report</button>`
            : ''
        }
        <button class="icon-button" type="button" data-theme-toggle aria-label="Toggle theme">◐</button>
      </div>
    </header>
    <main class="page" id="main-content">
      <header class="finding-header">
        <div>
          <p class="eyebrow"><strong>${escapeHtml(model.identity.findingId)}</strong> · ${escapeHtml(model.identity.lawId)}</p>
          <h1>${escapeHtml(model.rule.statement)}</h1>
          <p class="lede">${escapeHtml(model.whatBroke.summary)}</p>
        </div>
        <div class="finding-side">
          <div class="badges" aria-label="Finding status">
            ${badge('Broken', 'danger')}
            ${badge(`${model.identity.lawKindLabel} · ${model.identity.tierLabel}`, 'accent')}
            ${badge(model.integrity.label, integrityTone(model.integrity.status))}
            ${badge(model.replay.label, replayTone(model.replay.status))}
            ${model.redaction.count > 0 ? badge(model.redaction.label, 'warning') : ''}
          </div>
          <p class="finding-time">Created ${escapeHtml(model.identity.createdAt)} · Receipt schema v${String(model.integrity.receiptVersion)}</p>
        </div>
      </header>

      <section class="section what-broke" aria-labelledby="what-broke-title">
        <h2 id="what-broke-title" class="sr-only">What broke</h2>
        <div class="expected-observed">
          <div class="expectation"><span class="kicker">Expected</span><p>${escapeHtml(model.whatBroke.expected)}</p></div>
          <div class="expectation observed"><span class="kicker">Observed</span><p>${escapeHtml(model.whatBroke.observed)}</p></div>
        </div>
      </section>

      <div class="proof-layout">
        <section class="section" aria-labelledby="primary-visual-title">
          <div class="section-heading">
            <div>
              <span class="kicker">${escapeHtml(model.identity.lawKindLabel)}</span>
              <h2 id="primary-visual-title">Recorded proof</h2>
            </div>
          </div>
          ${renderPrimaryVisual(model.primaryVisual, options)}
        </section>
        ${minimalProof(model)}
      </div>

      ${shrinkSection(model)}
      ${replayRepairSection(model)}
      ${statusSections(model)}
      ${evidenceSection(model, options)}
      <footer class="page-footer">
        Generated deterministically from ${escapeHtml(model.identity.findingId)} · Receipt schema v${String(model.integrity.receiptVersion)}
      </footer>
    </main>
  </div>
  <script nonce="${ASSET_NONCE}">${VIEWER_SCRIPT}</script>
</body>
</html>`;
};

const filterOptions = (
  values: readonly string[],
  label: (value: string) => string = value => value,
): string =>
  values
    .map(
      value =>
        `<option value="${escapeHtml(value)}">${escapeHtml(
          label(value),
        )}</option>`,
    )
    .join('');

export const renderProjectHtml = (
  model: ProjectViewModel,
  options: RenderProjectOptions = {},
): string => {
  const mode = options.mode ?? 'static';
  const href =
    options.findingHref ??
    ((findingId: string) =>
      `findings/${encodeURIComponent(findingId)}.html`);
  const csp = viewerMetaContentSecurityPolicy({
    local: mode === 'local',
  });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
  <link rel="icon" type="image/svg+xml" href="${VIEWER_ICON}">
  <title>${escapeHtml(options.title ?? 'Findings · RuleReplay Viewer')}</title>
  <style nonce="${ASSET_NONCE}">${VIEWER_STYLES}</style>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to findings</a>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true">RR</span> RuleReplay Viewer</div>
      <div class="top-actions">
        <span class="badge ${mode === 'local' ? 'success' : ''}">${mode === 'local' ? 'Local only' : 'Static report'}</span>
        <button class="icon-button" type="button" data-theme-toggle aria-label="Toggle theme">◐</button>
      </div>
    </header>
    <main class="page project-page" id="main-content">
      <header class="project-header">
        <div>
          <p class="eyebrow">Project evidence</p>
          <h1>Behavioural findings</h1>
          <p class="lede">Every recorded contradiction, its replay state, and the smallest retained proof.</p>
        </div>
        <p class="finding-time">Evidence current through ${escapeHtml(model.generatedAt)}</p>
      </header>

      <section class="project-stats" aria-label="Finding summary">
        <div class="stat-card"><strong>${String(model.totals.findings)}</strong><span>Findings</span></div>
        <div class="stat-card"><strong>${String(model.totals.runs)}</strong><span>Runs represented</span></div>
        <div class="stat-card"><strong>${String(model.totals.laws)}</strong><span>Laws affected</span></div>
        <div class="stat-card danger-stat"><strong>${String(model.totals.reproduced)}</strong><span>Reproduced</span></div>
        <div class="stat-card success-stat"><strong>${String(model.totals.fixed)}</strong><span>Passed on replay</span></div>
        <div class="stat-card"><strong>${String(model.totals.unreplayed)}</strong><span>Not replayed</span></div>
        <div class="stat-card warning-stat"><strong>${String(model.totals.integrityWarnings)}</strong><span>Integrity warnings</span></div>
      </section>

      <section class="section" aria-labelledby="findings-title">
        <div class="section-heading project-section-heading">
          <div>
            <span class="kicker">Recorded evidence</span>
            <h2 id="findings-title">Findings</h2>
          </div>
          <p class="finding-count" aria-live="polite" data-project-count>${String(model.findings.length)} finding${model.findings.length === 1 ? '' : 's'}</p>
        </div>
        <div class="project-filters" aria-label="Finding filters">
          <label>Search<input type="search" data-project-search placeholder="Law, rule, or finding id"></label>
          <label>Law<select data-project-filter="law"><option value="">All laws</option>${filterOptions(model.filters.laws)}</select></label>
          <label>Type<select data-project-filter="kind"><option value="">All types</option>${filterOptions(model.filters.kinds)}</select></label>
          <label>Tier<select data-project-filter="tier"><option value="">All tiers</option>${filterOptions(model.filters.tiers)}</select></label>
          <label>Replay<select data-project-filter="replay"><option value="">All replay states</option>${filterOptions(model.filters.replayStatuses, value => value.replaceAll('-', ' '))}</select></label>
          <button class="button" type="button" data-project-reset>Reset</button>
        </div>
        ${
          model.findings.length === 0
            ? '<div class="empty-state"><h3>No findings recorded</h3><p>Run a RuleReplay law to create the first receipt-backed finding.</p></div>'
            : `<div class="project-table-wrap">
              <table class="data-table project-table">
                <thead><tr><th>Finding</th><th>Rule</th><th>Type / tier</th><th>Smallest proof</th><th>Replay</th><th>Integrity</th><th>Recorded</th></tr></thead>
                <tbody>${model.findings
                  .map(
                    finding => `<tr
                      data-project-finding
                      data-law="${escapeHtml(finding.lawId)}"
                      data-kind="${escapeHtml(finding.lawKind)}"
                      data-tier="${escapeHtml(finding.tier)}"
                      data-replay="${escapeHtml(finding.replayStatus)}"
                      data-search="${escapeHtml(
                        `${finding.findingId} ${finding.lawId} ${finding.rule}`.toLowerCase(),
                      )}">
                      <td><a class="finding-link mono" href="${escapeHtml(href(finding.findingId))}">${escapeHtml(finding.findingId)}</a></td>
                      <td><strong>${escapeHtml(finding.lawId)}</strong><span class="table-subtitle">${escapeHtml(finding.rule)}</span></td>
                      <td>${escapeHtml(finding.lawKindLabel)}<span class="table-subtitle">${escapeHtml(finding.tierLabel)}</span></td>
                      <td>${escapeHtml(finding.minimalSummary)}</td>
                      <td>${badge(finding.replayLabel, replayTone(finding.replayStatus))}</td>
                      <td>${badge(finding.integrityLabel, integrityTone(finding.integrityStatus))}${finding.redactedCount > 0 ? `<span class="table-subtitle">${String(finding.redactedCount)} redacted</span>` : ''}</td>
                      <td><time datetime="${escapeHtml(finding.createdAt)}">${escapeHtml(finding.createdAt)}</time></td>
                    </tr>`,
                  )
                  .join('')}</tbody>
              </table>
              <div class="empty-state" data-project-empty hidden><h3>No findings match</h3><p>Reset the filters to return to the complete evidence set.</p></div>
            </div>`
        }
      </section>

      <section class="section" aria-labelledby="runs-title">
        <div class="section-heading project-section-heading">
          <div>
            <span class="kicker">Recorded invocations</span>
            <h2 id="runs-title">Run summaries</h2>
          </div>
          <p class="finding-count">${String(model.runs.length)} run${model.runs.length === 1 ? '' : 's'}</p>
        </div>
        ${
          model.runs.length === 0
            ? '<p class="missing-note">These receipts predate durable run identity. Findings are not grouped by timestamp or inferred invocation.</p>'
            : `<div class="project-table-wrap">
                <table class="data-table history-table">
                  <thead><tr><th>Run</th><th>Recorded findings</th><th>Laws / tiers</th><th>Replay evidence</th><th>Recorded window</th></tr></thead>
                  <tbody>${model.runs
                    .map(
                      run => `<tr>
                        <td><code>${escapeHtml(run.runId)}</code>${run.plan ? `<span class="table-subtitle">${escapeHtml(run.plan)}</span>` : ''}</td>
                        <td><strong>${String(run.findingCount)}</strong><span class="table-subtitle">${String(run.integrityWarnings)} integrity warning${run.integrityWarnings === 1 ? '' : 's'}</span></td>
                        <td>${String(run.lawCount)} law${run.lawCount === 1 ? '' : 's'}<span class="table-subtitle">${escapeHtml(run.tiers.join(' → '))}</span><span class="table-subtitle">${escapeHtml(run.laws.join(', '))}</span></td>
                        <td>${String(run.reproduced)} reproduced · ${String(run.fixed)} fixed<span class="table-subtitle">${String(run.unreplayed)} not replayed</span></td>
                        <td>${escapeHtml(run.firstRecorded)}<span class="table-subtitle">${escapeHtml(run.lastRecorded)}</span></td>
                      </tr>`,
                    )
                    .join('')}</tbody>
                </table>
              </div>`
        }
      </section>

      <div class="project-columns">
        <section class="section" aria-labelledby="recurring-title">
          <div class="section-heading"><div><span class="kicker">Same structured contradiction</span><h2 id="recurring-title">Recurring failures</h2></div></div>
          ${
            model.recurringFailures.length === 0
              ? '<p class="missing-note">No repeated failure identity is recorded.</p>'
              : `<div class="recurring-list">${model.recurringFailures
                  .map(
                    group => `<article class="recurring-card">
                      <div><strong>${escapeHtml(group.lawId)}</strong> ${badge(`${String(group.count)} findings`, 'danger')}</div>
                      <p>${escapeHtml(group.relation)} · ${escapeHtml(group.classification)}</p>
                      <p class="table-subtitle">Paths: ${escapeHtml(group.paths.join(', '))}</p>
                      <div class="finding-id-list">${group.findingIds
                        .map(
                          findingId =>
                            `<a href="${escapeHtml(href(findingId))}">${escapeHtml(findingId)}</a>`,
                        )
                        .join(' ')}</div>
                    </article>`,
                  )
                  .join('')}</div>`
          }
        </section>
        <section class="section" aria-labelledby="history-title">
          <div class="section-heading"><div><span class="kicker">Chronological comparison</span><h2 id="history-title">Law history</h2></div></div>
          ${
            model.histories.length === 0
              ? '<p class="missing-note">No finding history is available.</p>'
              : `<table class="data-table history-table">
                  <thead><tr><th>Law</th><th>Findings</th><th>First / latest</th><th>Latest replay</th></tr></thead>
                  <tbody>${model.histories
                    .map(
                      history => `<tr>
                        <td><strong>${escapeHtml(history.lawId)}</strong><span class="table-subtitle">${escapeHtml(history.tiers.join(' → '))}</span></td>
                        <td>${String(history.count)}</td>
                        <td>${escapeHtml(history.firstSeen)}<span class="table-subtitle">${escapeHtml(history.lastSeen)}</span></td>
                        <td>${escapeHtml(history.latestReplayLabel)}</td>
                      </tr>`,
                    )
                    .join('')}</tbody>
                </table>`
          }
        </section>
      </div>

      ${
        model.issues.length > 0
          ? `<section class="section warning-section" aria-labelledby="issues-title">
              <div class="section-heading"><div><span class="kicker">Evidence unavailable</span><h2 id="issues-title">Findings that could not be loaded</h2></div></div>
              <ul>${model.issues
                .map(
                  issue =>
                    `<li><code>${escapeHtml(issue.target)}</code> — ${escapeHtml(issue.message)}</li>`,
                )
                .join('')}</ul>
            </section>`
          : ''
      }
      <footer class="page-footer">Generated deterministically from validated local RuleReplay evidence.</footer>
    </main>
  </div>
  <script nonce="${ASSET_NONCE}">${VIEWER_SCRIPT}</script>
</body>
</html>`;
};
