import {
  readFile,
} from 'node:fs/promises';
import {
  sep,
  resolve,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';

const root = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
);
const brief = await readFile(
  resolve(root, 'brief.txt'),
  'utf8',
);
const traceability = await readFile(
  resolve(root, 'docs/brief-traceability.md'),
  'utf8',
);
const assurancePath = resolve(
  root,
  'config/core-assurance.json',
);
const assurance = JSON.parse(
  await readFile(assurancePath, 'utf8'),
);
const strict = process.argv.includes('--strict');

const sectionNumbers = [
  ...brief.matchAll(/^# (\d+)\. /gm),
].map(match => Number(match[1]));
const expectedSections = Array.from(
  { length: 26 },
  (_, index) => index + 1,
);
if (
  JSON.stringify(sectionNumbers) !==
  JSON.stringify(expectedSections)
) {
  throw new Error(
    `brief.txt must contain numbered top-level sections 1–26; found ${sectionNumbers.join(', ')}.`,
  );
}

const rows = [
  ...traceability.matchAll(
    /^\| ([A-Z]+(?:-[A-Z0-9]+)+) \| ([^|]+) \| (verified|planned|non-code|non-goal) \| ([^|]+) \|$/gm,
  ),
].map(match => ({
  id: match[1],
  title: match[2].trim(),
  status: match[3],
  evidence: match[4].trim(),
}));
const duplicates = rows
  .map(row => row.id)
  .filter((id, index, ids) => ids.indexOf(id) !== index);
if (duplicates.length > 0) {
  throw new Error(
    `Duplicate traceability IDs: ${[...new Set(duplicates)].join(', ')}`,
  );
}

for (const section of expectedSections) {
  const id = `SECTION-${String(section).padStart(2, '0')}`;
  if (!rows.some(row => row.id === id)) {
    throw new Error(`Missing traceability row ${id}.`);
  }
}

const planned = rows.filter(row => row.status === 'planned');
if (strict && planned.length > 0) {
  throw new Error(
    `Brief traceability is incomplete:\n${planned
      .map(row => `- ${row.id}: ${row.title}`)
      .join('\n')}`,
  );
}

const missingEvidence = rows.filter(
  row =>
    row.status === 'verified' &&
    (
      row.evidence.length < 8 ||
      /\b(?:todo|tbd|planned)\b/i.test(row.evidence)
    ),
);
if (missingEvidence.length > 0) {
  throw new Error(
    `Verified traceability rows require concrete evidence:\n${missingEvidence
      .map(row => `- ${row.id}: ${row.evidence}`)
      .join('\n')}`,
  );
}

const requiredMethods = [
  'invariant',
  'metamorphic',
  'parity',
  'atomicity',
  'race',
];
if (
  !assurance ||
  typeof assurance !== 'object' ||
  Array.isArray(assurance)
) {
  throw new Error(
    'config/core-assurance.json must contain an assurance object.',
  );
}
if (assurance.version !== 1) {
  throw new Error(
    'config/core-assurance.json must use version 1.',
  );
}
if (
  JSON.stringify(assurance.methods) !==
  JSON.stringify(requiredMethods)
) {
  throw new Error(
    `Core assurance methods must be exactly: ${requiredMethods.join(', ')}.`,
  );
}
if (
  !Array.isArray(assurance.workflows) ||
  assurance.workflows.length !== 6
) {
  throw new Error(
    'Core assurance must define exactly six product workflows.',
  );
}

const workflowIds = new Set();
const sourceCache = new Map();
let evidenceCells = 0;
const exercisedAdapters = new Set();
for (const workflow of assurance.workflows) {
  if (
    !workflow ||
    typeof workflow !== 'object' ||
    Array.isArray(workflow)
  ) {
    throw new Error(
      'Every core assurance workflow must be an object.',
    );
  }
  if (
    typeof workflow.id !== 'string' ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(workflow.id)
  ) {
    throw new Error(
      `Invalid core assurance workflow id: ${String(workflow.id)}.`,
    );
  }
  if (workflowIds.has(workflow.id)) {
    throw new Error(
      `Duplicate core assurance workflow id: ${workflow.id}.`,
    );
  }
  workflowIds.add(workflow.id);
  if (
    typeof workflow.name !== 'string' ||
    !workflow.name.trim() ||
    typeof workflow.promise !== 'string' ||
    workflow.promise.length < 30
  ) {
    throw new Error(
      `Core assurance workflow "${workflow.id}" requires a visible name and product promise.`,
    );
  }
  if (
    !Array.isArray(workflow.boundaries) ||
    workflow.boundaries.length < 2 ||
    workflow.boundaries.some(
      boundary =>
        typeof boundary !== 'string' ||
        !boundary.trim(),
    )
  ) {
    throw new Error(
      `Core assurance workflow "${workflow.id}" requires at least two named boundaries.`,
    );
  }
  if (
    !Array.isArray(workflow.traceability) ||
    workflow.traceability.length < 1
  ) {
    throw new Error(
      `Core assurance workflow "${workflow.id}" requires traceability IDs.`,
    );
  }
  for (const id of workflow.traceability) {
    const row = rows.find(candidate => candidate.id === id);
    if (!row || row.status !== 'verified') {
      throw new Error(
        `Core assurance workflow "${workflow.id}" references traceability row "${String(id)}", which is not verified.`,
      );
    }
  }
  if (
    !workflow.evidence ||
    typeof workflow.evidence !== 'object' ||
    Array.isArray(workflow.evidence) ||
    JSON.stringify(Object.keys(workflow.evidence)) !==
      JSON.stringify(requiredMethods)
  ) {
    throw new Error(
      `Core assurance workflow "${workflow.id}" requires exactly one evidence cell for each assurance method.`,
    );
  }

  for (const method of requiredMethods) {
    const evidence = workflow.evidence[method];
    if (
      !evidence ||
      typeof evidence !== 'object' ||
      Array.isArray(evidence)
    ) {
      throw new Error(
        `Core assurance workflow "${workflow.id}" has invalid ${method} evidence.`,
      );
    }
    for (const field of [
      'testFile',
      'testName',
      'boundary',
      'replay',
    ]) {
      if (
        typeof evidence[field] !== 'string' ||
        !evidence[field].trim()
      ) {
        throw new Error(
          `Core assurance workflow "${workflow.id}" ${method} evidence requires ${field}.`,
        );
      }
    }
    if (
      !evidence.testFile.startsWith('packages/') ||
      !evidence.testFile.endsWith('.test.ts')
    ) {
      throw new Error(
        `Core assurance workflow "${workflow.id}" ${method} evidence must point to a package test file.`,
      );
    }
    const testPath = resolve(root, evidence.testFile);
    if (!testPath.startsWith(`${root}${sep}`)) {
      throw new Error(
        `Core assurance workflow "${workflow.id}" ${method} evidence leaves the repository.`,
      );
    }
    let source = sourceCache.get(testPath);
    if (source === undefined) {
      source = await readFile(testPath, 'utf8').catch(error => {
        throw new Error(
          `Core assurance evidence file is unreadable: ${evidence.testFile}.`,
          { cause: error },
        );
      });
      sourceCache.set(testPath, source);
    }
    if (!source.includes(`it('${evidence.testName}'`)) {
      throw new Error(
        `Core assurance evidence test is missing from ${evidence.testFile}: ${evidence.testName}.`,
      );
    }
    evidenceCells += 1;
    for (const adapter of [
      'mysql',
      'next',
      'php',
      'playwright',
      'postgres',
      'xstate',
    ]) {
      if (
        evidence.testFile.startsWith(
          `packages/${adapter}/`,
        )
      ) {
        exercisedAdapters.add(adapter);
      }
    }
  }
}
if (evidenceCells !== 30) {
  throw new Error(
    `Core assurance requires 30 evidence cells; found ${String(evidenceCells)}.`,
  );
}
for (const adapter of [
  'mysql',
  'next',
  'php',
  'playwright',
  'postgres',
  'xstate',
]) {
  if (!exercisedAdapters.has(adapter)) {
    throw new Error(
      `Core assurance must exercise the ${adapter} adapter.`,
    );
  }
}

process.stdout.write(
  `Brief traceability: ${rows.length} items, ${
    rows.length - planned.length
  } closed, ${planned.length} planned; 6 core workflows, ${String(
    evidenceCells,
  )} executable evidence cells${strict ? ' (strict)' : ''}.\n`,
);
