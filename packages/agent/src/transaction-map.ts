import {
  readFile,
} from 'node:fs/promises';
import {
  existingPathWithinRepository,
} from './repository-scope.js';
import * as ts from 'typescript';
import {
  redactSourceText,
} from './redact-source.js';
import type {
  TransactionBoundary,
  TransactionMap,
} from './types.js';

const callName = (
  expression: ts.Expression,
): string => {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text;
  }
  if (ts.isElementAccessExpression(expression)) {
    return expression.argumentExpression.getText();
  }
  return expression.getText();
};

const enclosingSymbol = (
  node: ts.Node,
): string | undefined => {
  let cursor: ts.Node | undefined = node.parent;
  while (cursor) {
    if (
      (ts.isFunctionDeclaration(cursor) ||
        ts.isMethodDeclaration(cursor) ||
        ts.isClassDeclaration(cursor)) &&
      cursor.name
    ) {
      return cursor.name.getText();
    }
    if (
      ts.isVariableDeclaration(cursor) &&
      ts.isIdentifier(cursor.name)
    ) {
      return cursor.name.text;
    }
    cursor = cursor.parent;
  }
  return undefined;
};

const stringArgument = (
  call: ts.CallExpression,
): string | undefined => {
  const first = call.arguments[0];
  return first &&
    (ts.isStringLiteral(first) ||
      ts.isNoSubstitutionTemplateLiteral(first))
    ? first.text
    : undefined;
};

const classification = (
  call: ts.CallExpression,
): TransactionBoundary['kind'] | undefined => {
  const name = callName(call.expression).toLowerCase();
  const expression = call.expression.getText().toLowerCase();
  if (
    name === '$transaction' ||
    name === 'transaction' ||
    name === 'withtransaction' ||
    name === 'begintransaction'
  ) {
    return 'transaction';
  }
  if (
    name === 'hit' &&
    (expression.includes('probe') ||
      Boolean(stringArgument(call)?.includes('.')))
  ) {
    return 'failpoint';
  }
  if (
    /(advisory|mutex|barrier|fencing|lock|claim)/.test(
      name,
    )
  ) {
    return 'lock';
  }
  if (
    /(send|publish|dispatch|deliver|notify|email|webhook|outbox|audit|provider|enqueue)/.test(
      name,
    ) ||
    /(provider|mailer|webhook|outbox|audit|queue)\./.test(
      expression,
    )
  ) {
    return 'side-effect';
  }
  return undefined;
};

const mapFile = async (
  path: string,
  file: string,
): Promise<TransactionBoundary[]> => {
  const source = await readFile(path, 'utf8').catch(
    () => undefined,
  );
  if (source === undefined) return [];
  const sourceFile = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x')
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS,
  );
  const boundaries: TransactionBoundary[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const kind = classification(node);
      if (kind) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(
            node.getStart(sourceFile),
          ).line + 1;
        const explicit =
          kind === 'failpoint'
            ? stringArgument(node)
            : undefined;
        const rawLabel =
          explicit ??
          node.expression.getText(sourceFile);
        boundaries.push({
          kind,
          label: redactSourceText(rawLabel).slice(0, 160),
          file,
          line,
          ...(enclosingSymbol(node)
            ? { symbol: enclosingSymbol(node) }
            : {}),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return boundaries;
};

export const buildTransactionMap = async (options: {
  repository: string;
  files: readonly string[];
  lawKind?: string;
}): Promise<TransactionMap> => {
  const scoped = (
    await Promise.all(
      [...new Set(options.files)].map(file =>
        existingPathWithinRepository(
          options.repository,
          file,
          'Transaction-map source file',
        ),
      ),
    )
  ).filter(
    (
      value,
    ): value is {
      path: string;
      relative: string;
    } => value !== undefined,
  );
  const files = scoped
    .map(file => file.relative)
    .sort();
  const boundaries = (
    await Promise.all(
      scoped.map(file =>
        mapFile(file.path, file.relative),
      ),
    )
  )
    .flat()
    .sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.line - right.line ||
        left.kind.localeCompare(right.kind),
    );
  const failpoints = boundaries.filter(
    boundary => boundary.kind === 'failpoint',
  );
  const sideEffects = boundaries.filter(
    boundary => boundary.kind === 'side-effect',
  );
  const locks = boundaries.filter(
    boundary => boundary.kind === 'lock',
  );
  const transactions = boundaries.filter(
    boundary => boundary.kind === 'transaction',
  );
  const warnings: string[] = [];
  if (sideEffects.length > 0 && transactions.length === 0) {
    warnings.push(
      'Side-effect-like calls were found without an inferred transaction boundary in the ranked files.',
    );
  }
  if (options.lawKind === 'atomic' && failpoints.length === 0) {
    warnings.push(
      'The failed atomic law has no statically visible probe.hit(...) call in the ranked files.',
    );
  }
  if (files.length === 0) {
    warnings.push(
      'No relevant source files were available for transaction inference.',
    );
  }
  return {
    inferred: true,
    files,
    boundaries,
    failpoints,
    sideEffects,
    locks,
    warnings,
  };
};
