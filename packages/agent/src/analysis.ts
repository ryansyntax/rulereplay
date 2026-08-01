import {
  stableStringify,
} from '@rulereplay/core';
import type {
  Receipt,
} from '@rulereplay/core';
import type {
  FindingAnalysis,
  RelevantSymbol,
  TransactionMap,
} from './types.js';

export const analyzeFinding = (
  receipt: Receipt,
): FindingAnalysis => {
  if (
    !receipt.observations ||
    typeof receipt.observations !== 'object' ||
    Array.isArray(receipt.observations)
  ) {
    return {
      groups: [],
      majorityAuthorities: [],
      divergentAuthorities: [],
    };
  }
  const groups = new Map<
    string,
    {
      authorities: string[];
      observation: unknown;
    }
  >();
  for (const [authority, observation] of Object.entries(
    receipt.observations,
  )) {
    const key = stableStringify(observation);
    const group: {
      authorities: string[];
      observation: unknown;
    } = groups.get(key) ?? {
      authorities: [],
      observation,
    };
    group.authorities.push(authority);
    groups.set(key, group);
  }
  const ordered = [...groups.values()].sort(
    (left, right) =>
      right.authorities.length - left.authorities.length ||
      left.authorities[0]!.localeCompare(
        right.authorities[0]!,
      ),
  );
  const majority = ordered[0];
  return {
    groups: ordered,
    majorityAuthorities:
      majority && majority.authorities.length > 1
        ? [...majority.authorities].sort()
        : [],
    divergentAuthorities:
      majority && majority.authorities.length > 1
        ? ordered
            .slice(1)
            .flatMap(group => group.authorities)
            .sort()
        : [],
  };
};

const fenced = (
  value: unknown,
  maximum = 4_000,
): string => {
  const text = stableStringify(value, 2);
  const limited =
    text.length > maximum
      ? `${text.slice(0, maximum)}\n... [truncated]`
      : text;
  return `\`\`\`json\n${limited}\n\`\`\``;
};

export const renderHealthyBoundaries = (
  receipt: Receipt,
  analysis: FindingAnalysis,
): string => {
  const lines = [
    '# Healthy boundaries',
    '',
    `Finding: \`${receipt.id}\``,
    '',
    'This file records agreement visible in the failure receipt. It is evidence about this minimal run, not proof that an implementation boundary is universally healthy.',
    '',
  ];
  if (analysis.groups.length === 0) {
    lines.push(
      'No named authority observation groups were available in the receipt.',
    );
    return `${lines.join('\n')}\n`;
  }
  analysis.groups.forEach((group, index) => {
    lines.push(
      `## Observation group ${index + 1}`,
      '',
      `Authorities: ${group.authorities
        .map(authority => `\`${authority}\``)
        .join(', ')}`,
      '',
      fenced(group.observation, 2_000),
      '',
    );
  });
  if (analysis.majorityAuthorities.length > 0) {
    lines.push(
      '## Agreement signal',
      '',
      `${analysis.majorityAuthorities
        .map(authority => `\`${authority}\``)
        .join(', ')} agreed for this counterexample.`,
      '',
    );
  }
  if (analysis.divergentAuthorities.length > 0) {
    lines.push(
      '## Divergence signal',
      '',
      `${analysis.divergentAuthorities
        .map(authority => `\`${authority}\``)
        .join(', ')} differed from the largest agreement group.`,
      '',
    );
  }
  return `${lines.join('\n')}\n`;
};

const symbolTable = (
  symbols: readonly RelevantSymbol[],
): string => {
  if (symbols.length === 0) {
    return 'No source symbols were ranked with sufficient evidence.';
  }
  return [
    '| Score | Symbol | Kind | Location | Evidence |',
    '| ---: | --- | --- | --- | --- |',
    ...symbols.slice(0, 15).map(
      symbol =>
        `| ${symbol.score} | \`${symbol.name}\` | ${symbol.kind} | \`${symbol.file}:${symbol.line}\` | ${
          symbol.reasons.join('; ') || 'term proximity'
        } |`,
    ),
  ].join('\n');
};

export const renderRepairContext = (options: {
  receipt: Receipt;
  agent: string;
  symbols: readonly RelevantSymbol[];
  transactionMap: TransactionMap;
  analysis: FindingAnalysis;
}): string => {
  const {
    receipt,
    agent,
    symbols,
    transactionMap,
    analysis,
  } = options;
  const likelyFiles = [
    ...new Set(symbols.slice(0, 15).map(symbol => symbol.file)),
  ];
  return `# RuleReplay repair context

## Objective

Repair \`${receipt.id}\` for agent \`${agent}\` without weakening the product law.

- Law: \`${receipt.lawId}\`
- Kind: \`${receipt.lawKind}\`
- Tier: \`${receipt.tier}\`
- Failure: ${receipt.error.message}
- Seed: \`${receipt.seed}\`
- Path: \`${receipt.path}\`
- Replay: \`${receipt.replay}\`

## Product guarantee

${receipt.description ?? receipt.lawId}

## Minimal world

${fenced(receipt.world)}

## Observed contradiction

${fenced(receipt.observations)}

## Ranked source scope

${symbolTable(symbols)}

${
  likelyFiles.length > 0
    ? `Start with these files:\n\n${likelyFiles
        .map(file => `- \`${file}\``)
        .join('\n')}`
    : 'No source file is recommended without further repository evidence.'
}

## Transaction and side-effect signals

The transaction map is statically inferred and must be confirmed against runtime behaviour.

- Transaction-like boundaries: ${
    transactionMap.boundaries.filter(
      boundary => boundary.kind === 'transaction',
    ).length
  }
- Named failpoints: ${transactionMap.failpoints.length}
- Side-effect-like calls: ${transactionMap.sideEffects.length}
- Lock or claim calls: ${transactionMap.locks.length}

${
  transactionMap.warnings.length > 0
    ? transactionMap.warnings
        .map(warning => `- Warning: ${warning}`)
        .join('\n')
    : 'No static transaction-map warnings.'
}

## Agreement evidence

${
  analysis.majorityAuthorities.length > 0
    ? `${analysis.majorityAuthorities
        .map(authority => `\`${authority}\``)
        .join(', ')} agreed in the minimal receipt. Preserve that agreement while repairing the divergent boundary.`
    : 'No majority authority group is established; do not assume one observation is privileged.'
}

## Repair constraints

- Preserve stable IDs and exact scope; do not broaden matching to a type, label, or first sibling.
- Do not weaken, skip, retag, or rewrite the failed law to make it pass.
- Do not move an external provider call across a transaction boundary without proving retry and receipt semantics.
- Keep historical ownership and immutable records intact unless the product law explicitly requires a migration.
- Keep secrets and personal data out of logs, fixtures, and receipts.
- Prefer the smallest boundary repair supported by the ranked evidence.

## Acceptance criteria

1. Replay \`${receipt.id}\` successfully.
2. Prove the affected law kills one exact scoped mutation and restore the source.
3. Run the affected package tests and typecheck.
4. Run the repository verification command.
5. Confirm no new RuleReplay finding replaces this contradiction.
6. Record any intentional schema, migration, or delivery-identity change.
`;
};
