import {
  basename,
  join,
  resolve,
} from 'node:path';
import {
  defaultConfig,
  readReceipt,
  redact,
  renderFindingMarkdown,
  stableStringify,
} from '@rulereplay/core';
import type {
  Receipt,
} from '@rulereplay/core';
import {
  analyzeFinding,
  renderHealthyBoundaries,
  renderRepairContext,
} from './analysis.js';
import {
  writePrivateFile,
} from './private-files.js';
import {
  findRelevantSymbols,
} from './symbols.js';
import {
  buildTransactionMap,
} from './transaction-map.js';
import type {
  RepairPacket,
} from './types.js';

const findingDirectory = (
  root: string,
  finding: string,
): {
  id: string;
  directory: string;
} => {
  const id = basename(finding);
  if (
    id !== finding ||
    !/^RULEREPLAY-[A-Za-z0-9_-]+$/.test(id)
  ) {
    throw new Error(
      `Invalid RuleReplay finding id: ${finding}`,
    );
  }
  return {
    id,
    directory: join(resolve(root), id),
  };
};

export interface GenerateRepairPacketOptions {
  finding: string;
  findingsDirectory: string;
  repository: string;
  agent?: string;
  redact?: readonly string[];
  maxFiles?: number;
  maxSymbols?: number;
}

export const generateRepairPacket = async (
  options: GenerateRepairPacketOptions,
): Promise<RepairPacket> => {
  const repository = resolve(options.repository);
  const target = findingDirectory(
    options.findingsDirectory,
    options.finding,
  );
  const receipt = await readReceipt(
    join(target.directory, 'receipt.json'),
  );
  if (receipt.id !== target.id) {
    throw new Error(
      `Finding directory "${target.id}" contains receipt "${receipt.id}".`,
    );
  }
  const patterns = [
    ...defaultConfig.redact,
    ...(options.redact ?? []),
  ];
  const relevantSymbols = redact(
    await findRelevantSymbols({
      repository,
      receipt,
      maxFiles: options.maxFiles,
      maxSymbols: options.maxSymbols,
    }),
    patterns,
  );
  const sourceFiles = [
    ...new Set(relevantSymbols.map(symbol => symbol.file)),
  ];
  const transactionMap = redact(
    await buildTransactionMap({
      repository,
      files: sourceFiles,
      lawKind: receipt.lawKind,
    }),
    patterns,
  );
  const analysis = analyzeFinding(receipt);
  const agent = options.agent ?? 'codex';
  const generated = new Date().toISOString();
  const outputs: Array<{
    name: string;
    content: string;
    executable?: boolean;
  }> = [
    {
      name: 'finding.md',
      content: `${renderFindingMarkdown(receipt).trimEnd()}\n`,
    },
    {
      name: 'relevant-symbols.json',
      content: `${stableStringify(
        {
          version: 1,
          generatedAt: generated,
          symbols: relevantSymbols,
        },
        2,
      )}\n`,
    },
    {
      name: 'transaction-map.json',
      content: `${stableStringify(
        {
          version: 1,
          generatedAt: generated,
          ...transactionMap,
        },
        2,
      )}\n`,
    },
    {
      name: 'healthy-boundaries.md',
      content: renderHealthyBoundaries(receipt, analysis),
    },
    {
      name: 'repair-context.md',
      content: renderRepairContext({
        receipt,
        agent,
        symbols: relevantSymbols,
        transactionMap,
        analysis,
      }),
    },
    {
      name: 'agent-manifest.json',
      content: `${stableStringify(
        {
          version: 1,
          finding: receipt.id,
          lawId: receipt.lawId,
          agent,
          generatedAt: generated,
          replay: receipt.replay,
          sourceFiles,
          acceptance: [
            'replay passes',
            'affected law kills a scoped mutation and restores source',
            'affected tests pass',
            'typecheck passes',
            'repository verification passes',
          ],
        },
        2,
      )}\n`,
    },
    {
      name: 'replay.sh',
      content: `#!/usr/bin/env sh\nset -eu\nnpx rulereplay replay ${target.id}\n`,
      executable: true,
    },
  ];
  await Promise.all(
    outputs.map(output =>
      writePrivateFile(
        join(target.directory, output.name),
        output.content,
        {
          executable: output.executable,
        },
      ),
    ),
  );
  return {
    directory: target.directory,
    receipt,
    relevantSymbols,
    transactionMap,
    files: outputs.map(output =>
      join(target.directory, output.name),
    ),
  };
};
