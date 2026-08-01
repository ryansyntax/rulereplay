import {
  readFile,
  stat,
} from 'node:fs/promises';
import {
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path';
import type {
  Receipt,
} from '@rulereplay/core';
import fg from 'fast-glob';
import * as ts from 'typescript';
import {
  redactSourceText,
} from './redact-source.js';
import {
  existingPathWithinRepository,
} from './repository-scope.js';
import type {
  RelevantSymbol,
} from './types.js';

const SOURCE_PATTERNS = [
  '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
] as const;

const IGNORED = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/.rulereplay/**',
  '**/.git/**',
  '**/test-results/**',
  '**/playwright-report/**',
] as const;

const STOP_WORDS = new Set([
  'after',
  'before',
  'boolean',
  'browser',
  'changed',
  'rulereplay',
  'context',
  'error',
  'expected',
  'failed',
  'failure',
  'finding',
  'function',
  'generated',
  'message',
  'observed',
  'observation',
  'result',
  'runtime',
  'string',
  'unknown',
  'world',
]);

const collectObjectKeys = (
  value: unknown,
  output: Set<string>,
  depth = 0,
): void => {
  if (
    depth > 5 ||
    !value ||
    typeof value !== 'object'
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 20)) {
      collectObjectKeys(item, output, depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    output.add(key);
    collectObjectKeys(child, output, depth + 1);
  }
};

const tokenize = (
  value: string,
): string[] =>
  value
    .split(/[^A-Za-z0-9_$]+/)
    .flatMap(part =>
      part
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(' '),
    )
    .map(part => part.toLowerCase())
    .filter(
      part =>
        part.length >= 3 &&
        part.length <= 60 &&
        !STOP_WORDS.has(part) &&
        !/^\d+$/.test(part),
    );

export const findingSearchTerms = (
  receipt: Receipt,
): string[] => {
  const keys = new Set<string>();
  collectObjectKeys(receipt.world, keys);
  collectObjectKeys(receipt.observations, keys);
  const values = [
    receipt.lawId,
    receipt.description ?? '',
    receipt.error.message,
    ...keys,
    ...(receipt.covers ?? []),
    ...(receipt.transformations ?? []),
  ];
  return [...new Set(values.flatMap(tokenize))].sort();
};

interface StackLocation {
  absolute: string;
  line?: number;
}

const stackLocations = (
  repository: string,
  stack?: string,
): StackLocation[] => {
  if (!stack) return [];
  const output: StackLocation[] = [];
  const pattern =
    /(?:file:\/\/)?((?:\/|[A-Za-z]:[\\/])[^:\n)]+?\.(?:[cm]?[jt]sx?)):(\d+)(?::\d+)?/g;
  for (const match of stack.matchAll(pattern)) {
    const raw = match[1];
    if (!raw) continue;
    const absolute = resolve(
      isAbsolute(raw) ? raw : resolve(repository, raw),
    );
    const within = relative(repository, absolute);
    if (within.startsWith('..') || isAbsolute(within)) continue;
    output.push({
      absolute,
      ...(match[2] ? { line: Number(match[2]) } : {}),
    });
  }
  return output;
};

const relativePath = (
  repository: string,
  path: string,
): string => relative(repository, path).split(sep).join('/');

const declarationName = (
  node: ts.Node,
): string | undefined => {
  if (ts.isVariableDeclaration(node)) {
    return ts.isIdentifier(node.name)
      ? node.name.text
      : node.name.getText();
  }
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isPropertyDeclaration(node)) &&
    node.name
  ) {
    return node.name.getText();
  }
  return undefined;
};

const declarationKind = (node: ts.Node): string => {
  if (ts.isFunctionDeclaration(node)) return 'function';
  if (ts.isClassDeclaration(node)) return 'class';
  if (ts.isInterfaceDeclaration(node)) return 'interface';
  if (ts.isTypeAliasDeclaration(node)) return 'type';
  if (ts.isEnumDeclaration(node)) return 'enum';
  if (ts.isVariableDeclaration(node)) return 'variable';
  if (
    ts.isMethodDeclaration(node) ||
    ts.isMethodSignature(node)
  ) {
    return 'method';
  }
  if (ts.isPropertyDeclaration(node)) return 'property';
  return 'declaration';
};

const hasExportModifier = (node: ts.Node): boolean => {
  const target = ts.isVariableDeclaration(node)
    ? node.parent.parent
    : node;
  return Boolean(
    ts.canHaveModifiers(target) &&
      ts
        .getModifiers(target)
        ?.some(
          modifier =>
            modifier.kind === ts.SyntaxKind.ExportKeyword ||
            modifier.kind === ts.SyntaxKind.DefaultKeyword,
        ),
  );
};

interface IndexedSymbol {
  name: string;
  kind: string;
  line: number;
  endLine: number;
  exported: boolean;
}

const indexSymbols = (
  path: string,
  source: string,
): IndexedSymbol[] => {
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x')
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS,
  );
  const symbols: IndexedSymbol[] = [];
  const visit = (node: ts.Node): void => {
    const name = declarationName(node);
    if (name) {
      const start = file.getLineAndCharacterOfPosition(
        node.getStart(file),
      );
      const end = file.getLineAndCharacterOfPosition(
        node.getEnd(),
      );
      symbols.push({
        name,
        kind: declarationKind(node),
        line: start.line + 1,
        endLine: end.line + 1,
        exported: hasExportModifier(node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return symbols;
};

const excerptFor = (
  source: string,
  line: number,
  endLine: number,
): string => {
  const lines = source.split(/\r?\n/);
  const start = Math.max(0, line - 3);
  const end = Math.min(
    lines.length,
    Math.min(endLine + 2, line + 18),
  );
  return redactSourceText(
    lines
      .slice(start, end)
      .map(
        (text, index) =>
          `${String(start + index + 1).padStart(5, ' ')} | ${text}`,
      )
      .join('\n'),
  );
};

export interface FindRelevantSymbolsOptions {
  repository: string;
  receipt: Receipt;
  maxFiles?: number;
  maxSymbols?: number;
  maxFileBytes?: number;
}

export const findRelevantSymbols = async (
  options: FindRelevantSymbolsOptions,
): Promise<RelevantSymbol[]> => {
  const repository = resolve(options.repository);
  const terms = findingSearchTerms(options.receipt);
  const locations = stackLocations(
    repository,
    options.receipt.error.stack,
  );
  const stackByFile = new Map(
    locations.map(location => [
      location.absolute,
      location.line,
    ]),
  );
  const discovered = await fg([...SOURCE_PATTERNS], {
    cwd: repository,
    absolute: true,
    onlyFiles: true,
    unique: true,
    followSymbolicLinks: false,
    ignore: [...IGNORED],
  });
  const ordered = [
    ...stackByFile.keys(),
    ...discovered.sort(),
  ].filter(
    (path, index, values) =>
      values.indexOf(path) === index,
  );
  const maxFiles = options.maxFiles ?? 2_000;
  const maxSymbols = options.maxSymbols ?? 40;
  const maxFileBytes = options.maxFileBytes ?? 1_000_000;
  const relevant: RelevantSymbol[] = [];

  for (const path of ordered.slice(0, maxFiles)) {
    const scoped = await existingPathWithinRepository(
      repository,
      path,
      'Source file',
    );
    if (!scoped) continue;
    const details = await stat(scoped.path).catch(
      () => undefined,
    );
    if (!details?.isFile() || details.size > maxFileBytes) {
      continue;
    }
    const source = await readFile(scoped.path, 'utf8').catch(
      () => undefined,
    );
    if (source === undefined) continue;
    const file = scoped.relative;
    const lowerFile = file.toLowerCase();
    const lowerSource = source.toLowerCase();
    const stackLine = stackByFile.get(path);
    const symbols = indexSymbols(scoped.path, source);
    if (symbols.length === 0 && stackLine !== undefined) {
      symbols.push({
        name: '<module>',
        kind: 'module',
        line: stackLine,
        endLine: stackLine,
        exported: false,
      });
    }
    for (const symbol of symbols) {
      const reasons: string[] = [];
      let score = 0;
      if (stackLine !== undefined) {
        const distance =
          stackLine >= symbol.line &&
          stackLine <= symbol.endLine
            ? 0
            : Math.min(
                Math.abs(stackLine - symbol.line),
                Math.abs(stackLine - symbol.endLine),
              );
        if (distance === 0) {
          score += 120;
          reasons.push('contains a receipt stack frame');
        } else if (distance <= 8) {
          score += 50 - distance;
          reasons.push('near a receipt stack frame');
        }
      }
      const lowerName = symbol.name.toLowerCase();
      for (const term of terms) {
        if (lowerName.includes(term)) {
          score += 24;
          reasons.push(`symbol matches "${term}"`);
        } else if (lowerFile.includes(term)) {
          score += 8;
          reasons.push(`file path matches "${term}"`);
        } else if (lowerSource.includes(term)) {
          score += 1;
        }
      }
      if (score === 0) continue;
      relevant.push({
        ...symbol,
        file,
        score,
        reasons: [...new Set(reasons)].slice(0, 8),
        excerpt: excerptFor(
          source,
          symbol.line,
          symbol.endLine,
        ),
      });
    }
  }

  return relevant
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.file.localeCompare(right.file) ||
        left.line - right.line,
    )
    .slice(0, maxSymbols);
};
