import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ReceiptStore,
  defaultEnvironment,
  singleCaseShrinkProvenance,
} from '@rulereplay/core';
import {
  generateRepairPacket,
  buildTransactionMap,
  redactSourceText,
  runMutationAssuranceCheck,
  runVerificationCommand,
  verifyRepair,
} from '@rulereplay/agent';
import {
  describe,
  expect,
  it,
} from 'vitest';

describe('agent repair packets', () => {
  it('builds a private, redacted, evidence-ranked repair packet', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-repo-'),
    );
    const findings = join(repository, '.rulereplay', 'findings');
    const sourceDirectory = join(repository, 'src');
    await mkdir(sourceDirectory, { recursive: true });
    const sourcePath = join(
      sourceDirectory,
      'submit-supplier.ts',
    );
    await writeFile(
      sourcePath,
      `export async function submitSupplier(
  database: any,
  probe: any,
  audit: any,
  provider: any,
) {
  return database.$transaction(async () => {
    await probe.hit('submission.after-create');
    await audit.record({ requestId: 'request-1' });
    await provider.sendEmail({
      token: 'literal-secret',
    });
  });
}
`,
    );
    await writeFile(
      join(repository, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        scripts: {
          verify: 'node -e "process.exit(0)"',
        },
      }),
    );
    const store = new ReceiptStore({
      directory: findings,
      redact: ['world.token'],
    });
    const receiptWorld = {
      supplierId: 'supplier-1',
      token: 'world-secret',
    };
    const written = await store.write({
      lawId: 'submission.authorities-preserve-compliance',
      lawKind: 'parity',
      description:
        'Submission and reports preserve compliance.',
      tier: 'postgres',
      seed: 20260725,
      path: '0:0',
      shrinkCount: 0,
      shrink: singleCaseShrinkProvenance({
        world: receiptWorld,
        seed: 20260725,
        path: '0:0',
      }),
      world: receiptWorld,
      observations: {
        core: {
          status: 'RED',
          missingRequirementIds: ['custom-01'],
        },
        detail: {
          status: 'RED',
          missingRequirementIds: ['custom-01'],
        },
        report: {
          status: 'GREEN',
          missingRequirementIds: [],
        },
      },
      history: [],
      error: {
        name: 'RuleReplayAssertionError',
        message:
          'Core and report disagree at missingRequirementIds.',
        stack: `RuleReplayAssertionError: disagreement\n    at submitSupplier (${sourcePath}:8:5)`,
      },
      environment: defaultEnvironment(),
      tags: ['critical'],
      covers: ['submission-compliance'],
    });

    const packet = await generateRepairPacket({
      finding: written.receipt.id,
      findingsDirectory: findings,
      repository,
      agent: 'codex',
    });
    expect(packet.relevantSymbols[0]).toEqual(
      expect.objectContaining({
        name: 'submitSupplier',
        file: 'src/submit-supplier.ts',
      }),
    );
    expect(
      packet.transactionMap.boundaries.map(
        boundary => boundary.kind,
      ),
    ).toEqual(
      expect.arrayContaining([
        'transaction',
        'failpoint',
        'side-effect',
      ]),
    );

    const names = await readdir(packet.directory);
    expect(names).toEqual(
      expect.arrayContaining([
        'agent-manifest.json',
        'finding.md',
        'healthy-boundaries.md',
        'history.json',
        'observations.json',
        'receipt.json',
        'relevant-symbols.json',
        'repair-context.md',
        'replay.sh',
        'transaction-map.json',
        'world.json',
      ]),
    );
    const relevant = await readFile(
      join(packet.directory, 'relevant-symbols.json'),
      'utf8',
    );
    const repair = await readFile(
      join(packet.directory, 'repair-context.md'),
      'utf8',
    );
    const healthy = await readFile(
      join(packet.directory, 'healthy-boundaries.md'),
      'utf8',
    );
    expect(relevant).not.toContain('literal-secret');
    expect(repair).not.toContain('world-secret');
    expect(repair).toContain(
      'do not broaden matching to a type',
    );
    expect(healthy).toContain('`core`, `detail`');
    expect(healthy).toContain(
      'evidence about this minimal run, not proof',
    );

    const repairMode = (
      await stat(join(packet.directory, 'repair-context.md'))
    ).mode & 0o777;
    const replayMode = (
      await stat(join(packet.directory, 'replay.sh'))
    ).mode & 0o777;
    expect(repairMode).toBe(0o600);
    expect(replayMode).toBe(0o700);
  });

  it('redacts common source literals without obscuring identifiers', () => {
    expect(
      redactSourceText(
        `const token = "secret";\nconst tokenId = "visible";\nauthorization: 'Bearer abc.123'`,
      ),
    ).toBe(
      `const token = "[REDACTED]";\nconst tokenId = "visible";\nauthorization: '[REDACTED]'`,
    );
    const structured = redactSourceText(
      `const payload = {"token": "json-secret"};\nconst url = "https://example.test/?access_token=query-secret&stable=yes";`,
    );
    expect(structured).toContain(
      `{"token": "[REDACTED]"}`,
    );
    expect(structured).toContain(
      'access_token=[REDACTED]&stable=yes',
    );
    expect(structured).not.toContain('json-secret');
    expect(structured).not.toContain('query-secret');
  });

  it('refuses transaction-map source files outside the repository', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-scope-'),
    );
    const outside = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-outside-'),
    );
    const outsideFile = join(outside, 'private.ts');
    await writeFile(
      outsideFile,
      `export const token = "must-not-be-read";`,
    );

    await expect(
      buildTransactionMap({
        repository,
        files: [outsideFile],
      }),
    ).rejects.toThrow(/escapes the repository root/);
  });
});

describe('scoped patch verification', () => {
  it('requires a focused law to kill a scoped mutation before accepting a finding repair', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-mutation-'),
    );
    const sourceDirectory = join(repository, 'src');
    await mkdir(sourceDirectory);
    const sourcePath = join(
      sourceDirectory,
      'approval.mjs',
    );
    const originalSource = `export const canApprove = status =>
  status === 'complete';
`;
    await writeFile(sourcePath, originalSource);
    await chmod(sourcePath, 0o744);
    await writeFile(
      join(repository, 'approval.law.mjs'),
      `import { canApprove } from './src/approval.mjs';

if (canApprove('missing') !== false) {
  console.error(
    'approval.missing-work-is-never-approved: missing work detected',
  );
  process.exit(1);
}

console.log(
  'approval.missing-work-is-never-approved passed',
);
`,
    );
    await writeFile(
      join(repository, 'package.json'),
      JSON.stringify({ name: 'mutation-fixture' }),
    );
    const reportPath = join(
      repository,
      '.rulereplay',
      'mutation-report.json',
    );

    const verification = await verifyRepair({
      repository,
      finding: 'RULEREPLAY-0001',
      mutations: [
        {
          id: 'approval-inversion',
          lawId:
            'approval.missing-work-is-never-approved',
          file: 'src/approval.mjs',
          find: `status === 'complete'`,
          replace: `status !== 'complete'`,
          command: {
            command: process.execPath,
            args: ['approval.law.mjs'],
            label: 'Focused approval law',
          },
          failureOutputIncludes: [
            'missing work detected',
          ],
        },
      ],
      commands: [
        {
          command: process.execPath,
          args: [
            '-e',
            'console.log("final verification passed")',
          ],
          label: 'Final verification',
        },
      ],
      reportPath,
    });

    expect(verification.ok).toBe(true);
    expect(verification.mutationAssurance).toEqual(
      expect.objectContaining({
        required: true,
        ok: true,
        checks: [
          expect.objectContaining({
            id: 'approval-inversion',
            lawId:
              'approval.missing-work-is-never-approved',
            file: 'src/approval.mjs',
            status: 'killed',
            restored: true,
            originalHash:
              expect.stringMatching(/^[a-f0-9]{64}$/),
            mutatedHash:
              expect.stringMatching(/^[a-f0-9]{64}$/),
            baseline: expect.objectContaining({
              status: 'passed',
            }),
            mutation: expect.objectContaining({
              status: 'failed',
              exitCode: 1,
            }),
          }),
        ],
      }),
    );
    expect(
      verification.mutationAssurance?.checks[0]
        ?.originalHash,
    ).not.toBe(
      verification.mutationAssurance?.checks[0]
        ?.mutatedHash,
    );
    expect(verification.results).toEqual([
      expect.objectContaining({
        label: 'Final verification',
        status: 'passed',
      }),
    ]);
    expect(await readFile(sourcePath, 'utf8')).toBe(
      originalSource,
    );
    expect((await stat(sourcePath)).mode & 0o777).toBe(
      0o744,
    );
    expect(
      await readdir(
        join(repository, '.rulereplay', 'mutations'),
      ),
    ).toEqual([]);
    const report = await readFile(reportPath, 'utf8');
    expect(report).toContain('"status": "killed"');
    expect(report).not.toContain(
      `status !== 'complete'`,
    );
    expect((await stat(reportPath)).mode & 0o777).toBe(
      0o600,
    );
  });

  it('rejects a surviving mutation and restores the source before stopping', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-survivor-'),
    );
    const sourcePath = join(repository, 'policy.mjs');
    const originalSource = `export const policy = true;\n`;
    await writeFile(sourcePath, originalSource);
    await writeFile(
      join(repository, 'policy.law.mjs'),
      `console.log('policy.critical-law passed');\n`,
    );
    const finalMarker = join(repository, 'final-ran');

    const verification = await verifyRepair({
      repository,
      mutations: [
        {
          id: 'unused-policy-toggle',
          lawId: 'policy.critical-law',
          file: 'policy.mjs',
          find: 'policy = true',
          replace: 'policy = false',
          command: {
            command: process.execPath,
            args: ['policy.law.mjs'],
          },
        },
      ],
      commands: [
        {
          command: process.execPath,
          args: [
            '-e',
            `require('node:fs').writeFileSync(${JSON.stringify(
              finalMarker,
            )}, 'ran')`,
          ],
        },
      ],
    });

    expect(verification.ok).toBe(false);
    expect(
      verification.mutationAssurance?.checks[0],
    ).toEqual(
      expect.objectContaining({
        status: 'survived',
        restored: true,
        reason:
          'Affected law passed while the defect was present.',
      }),
    );
    expect(verification.results).toEqual([]);
    expect(await readFile(sourcePath, 'utf8')).toBe(
      originalSource,
    );
    await expect(
      readFile(finalMarker, 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('restores a mutation after the focused law times out', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-mutation-timeout-'),
    );
    const sourcePath = join(repository, 'runtime.mjs');
    const originalSource = `export const shouldHang = false;\n`;
    await writeFile(sourcePath, originalSource);
    await writeFile(
      join(repository, 'runtime.law.mjs'),
      `import { shouldHang } from './runtime.mjs';

if (shouldHang) {
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1_000);
} else {
  console.log('runtime.bounded-law passed');
}
`,
    );

    const result = await runMutationAssuranceCheck(
      {
        id: 'runtime-hang',
        lawId: 'runtime.bounded-law',
        file: 'runtime.mjs',
        find: 'shouldHang = false',
        replace: 'shouldHang = true',
        command: {
          command: process.execPath,
          args: ['runtime.law.mjs'],
          // Leave enough room for a cold Node process on loaded CI hosts;
          // the mutated branch remains alive indefinitely.
          timeoutMs: 1_000,
          killGraceMs: 40,
        },
      },
      { repository },
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'inconclusive',
        restored: true,
        reason: 'Focused mutation command timed out.',
        mutation: expect.objectContaining({
          status: 'timed-out',
        }),
      }),
    );
    expect(await readFile(sourcePath, 'utf8')).toBe(
      originalSource,
    );
  });

  it('fails closed when finding-scoped repair verification omits mutation assurance', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-required-mutation-'),
    );
    await writeFile(
      join(repository, 'package.json'),
      JSON.stringify({ name: 'mutation-required' }),
    );
    const verification = await verifyRepair({
      repository,
      finding: 'RULEREPLAY-0001',
      commands: [],
    });

    expect(verification.ok).toBe(false);
    expect(verification.results).toEqual([]);
    expect(verification.mutationAssurance).toEqual({
      required: true,
      ok: false,
      checks: [],
      reason:
        'Repair acceptance requires at least one scoped mutation assurance check.',
    });
    expect(verification.acceptanceFailures).toEqual([
      'Repair acceptance requires at least one scoped mutation assurance check.',
      'Finding-scoped repair acceptance requires at least one final verification command.',
    ]);
  });

  it('refuses mutation targets outside the repository', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-mutation-scope-'),
    );
    const outside = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-mutation-outside-'),
    );
    const outsideFile = join(outside, 'private.mjs');
    await writeFile(
      outsideFile,
      'export const privateValue = true;\n',
    );

    await expect(
      runMutationAssuranceCheck(
        {
          id: 'outside-file',
          lawId: 'scope.never-escapes',
          file: outsideFile,
          find: 'true',
          replace: 'false',
          command: {
            command: process.execPath,
            args: ['-e', 'process.exit(0)'],
          },
        },
        { repository },
      ),
    ).rejects.toThrow(/escapes the repository root/);
    expect(await readFile(outsideFile, 'utf8')).toBe(
      'export const privateValue = true;\n',
    );
  });

  it('runs commands without a shell and stops on the first failure', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-verify-'),
    );
    await writeFile(
      join(repository, 'package.json'),
      JSON.stringify({ name: 'verify-fixture' }),
    );
    const marker = join(repository, 'report.json');
    await chmod(repository, 0o700);
    const verification = await verifyRepair({
      repository,
      commands: [
        {
          command: process.execPath,
          args: ['-e', 'console.log("first passed")'],
          label: 'first',
        },
        {
          command: process.execPath,
          args: [
            '-e',
            'console.error("second failed"); process.exit(3)',
          ],
          label: 'second',
        },
        {
          command: process.execPath,
          args: ['-e', 'console.log("must not run")'],
          label: 'third',
        },
      ],
      reportPath: marker,
    });
    expect(verification.ok).toBe(false);
    expect(verification.results).toHaveLength(2);
    expect(verification.results[0]).toEqual(
      expect.objectContaining({
        label: 'first',
        status: 'passed',
      }),
    );
    expect(verification.results[1]).toEqual(
      expect.objectContaining({
        label: 'second',
        status: 'failed',
        exitCode: 3,
      }),
    );
    expect(await readFile(marker, 'utf8')).toContain(
      '"ok": false',
    );
  });

  it('force-terminates commands that ignore the graceful timeout', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-timeout-'),
    );
    const result = await runVerificationCommand(
      {
        command: process.execPath,
        args: [
          '-e',
          'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);',
        ],
        timeoutMs: 100,
        killGraceMs: 40,
      },
      { repository },
    );

    expect(result.status).toBe('timed-out');
    expect(result.durationMs).toBeLessThan(1_000);
  });

  it('keeps verification reports inside the repository', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-report-scope-'),
    );
    await expect(
      verifyRepair({
        repository,
        commands: [],
        reportPath: '../outside-report.json',
      }),
    ).rejects.toThrow(/escapes the repository root/);
  });

  it('rejects report paths whose parent symlink leaves the repository', async () => {
    const repository = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-report-link-'),
    );
    const outside = await mkdtemp(
      join(tmpdir(), 'rulereplay-agent-report-outside-'),
    );
    await symlink(outside, join(repository, 'linked'));

    await expect(
      verifyRepair({
        repository,
        commands: [],
        reportPath: 'linked/report.json',
      }),
    ).rejects.toThrow(
      /resolves outside the repository root/,
    );
    await expect(
      readFile(join(outside, 'report.json'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
