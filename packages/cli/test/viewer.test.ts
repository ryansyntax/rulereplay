import {
  createHash,
} from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import {
  ReceiptStore,
  defineConfig,
} from '@rulereplay/core';
import type {
  Receipt,
} from '@rulereplay/core';
import {
  executeProjectCommand,
  createProjectViewer,
  loadFindingViewModel,
  loadProjectViewModel,
  parseArguments,
  resolveFindingLocation,
  startFindingViewerServer,
  writeFindingReport,
  writeProjectReport,
} from '@rulereplay/cli';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  raceReceipt,
  invariantReceipt,
} from '../../view-model/test/fixtures.js';

const writeFixtureFinding = async (
  root: string,
  sourceReceipt: Receipt = raceReceipt,
) => {
  const findingsDirectory = join(root, 'findings');
  const store = new ReceiptStore({
    directory: findingsDirectory,
  });
  const {
    receiptVersion: _receiptVersion,
    id: _id,
    replay: _replay,
    createdAt: _createdAt,
    ...input
  } = sourceReceipt;
  const written = await store.write(input);
  return {
    findingsDirectory,
    ...written,
  };
};

const writeRaceFinding = (root: string) =>
  writeFixtureFinding(root);

describe('RuleReplay Viewer CLI support', () => {
  it('loads finding ids, directories, and receipt paths without rerunning a law', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-viewer-cli-'),
    );
    const finding = await writeRaceFinding(root);
    const byId = await loadFindingViewModel({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: finding.receipt.id,
    });
    expect(byId.identity.findingId).toBe(finding.receipt.id);
    expect(byId.integrity.status).toBe('verified');

    const byDirectory = await loadFindingViewModel({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: finding.directory,
    });
    expect(byDirectory).toEqual(byId);

    const location = await resolveFindingLocation({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: join(finding.directory, 'receipt.json'),
    });
    expect(location).toEqual({
      directory: finding.directory,
      receiptPath: join(
        finding.directory,
        'receipt.json',
      ),
    });
  });

  it('writes a private, self-contained static report', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-report-cli-'),
    );
    const finding = await writeRaceFinding(root);
    const model = await loadFindingViewModel({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: finding.receipt.id,
    });
    const output = join(root, 'artifacts', 'finding.html');
    expect(
      await writeFindingReport({ model, output }),
    ).toBe(output);
    const source = await readFile(output, 'utf8');
    expect(source).toContain('<!doctype html>');
    expect(source).toContain(finding.receipt.id);
    expect(source).toContain(
      'Review redacted fields before sharing',
    );
    expect((await stat(output)).mode & 0o777).toBe(0o600);
  });

  it('embeds receipt-hash-verified screenshots without external requests', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-report-artifact-'),
    );
    const screenshot = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const artifactPath = join(
      root,
      'browser-artifact.png',
    );
    await writeFile(artifactPath, screenshot);
    const finding = await writeFixtureFinding(root, {
      ...raceReceipt,
      evidence: {
        ...raceReceipt.evidence,
        artifacts: [
          {
            id: 'artifact-1',
            type: 'screenshot',
            name: 'Download route after violation',
            path: artifactPath,
            mediaType: 'image/png',
            sha256: createHash('sha256')
              .update(screenshot)
              .digest('hex'),
          },
        ],
      },
    });
    const model = await loadFindingViewModel({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: finding.receipt.id,
    });
    expect(model.evidence.artifacts[0]).toEqual(
      expect.objectContaining({
        status: 'present',
        dataUrl: expect.stringMatching(
          /^data:image\/png;base64,/,
        ),
      }),
    );
    const output = join(root, 'artifact-report.html');
    await writeFindingReport({ model, output });
    const html = await readFile(output, 'utf8');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain(
      'data:image/png;base64,',
    );
    expect(html).not.toContain(
      `<img src="${artifactPath}`,
    );
  });

  it('exposes static report generation through the project command', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-report-command-'),
    );
    const finding = await writeRaceFinding(root);
    const stdout: string[] = [];
    const output = join(root, 'report.html');
    const code = await executeProjectCommand(
      {
        cwd: root,
        config: defineConfig({
          receiptsDirectory: finding.findingsDirectory,
        }),
        tiers: {},
        laws: [],
        lawFiles: [],
      },
      parseArguments([
        'report',
        finding.receipt.id,
        '--output',
        output,
      ]),
      {
        stdout: message => stdout.push(message),
        stderr: () => undefined,
      },
    );
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain(
      'Static RuleReplay report written',
    );
    expect(await readFile(output, 'utf8')).toContain(
      finding.receipt.id,
    );
  });

  it('detects a sidecar that no longer matches the receipt', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-viewer-tamper-'),
    );
    const finding = await writeRaceFinding(root);
    await writeFile(
      join(finding.directory, 'observations.json'),
      '{}\n',
      'utf8',
    );
    const model = await loadFindingViewModel({
      cwd: root,
      findingsDirectory: finding.findingsDirectory,
      target: finding.receipt.id,
    });
    expect(model.integrity.status).toBe('failed');
    expect(
      model.integrity.files.find(
        file => file.name === 'observations.json',
      )?.status,
    ).toBe('modified');
  });

  it('fails clearly for unsupported or malformed receipts', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-viewer-invalid-'),
    );
    const findingDirectory = join(
      root,
      'findings',
      'RULEREPLAY-9999',
    );
    await mkdir(findingDirectory, { recursive: true });
    await writeFile(
      join(findingDirectory, 'receipt.json'),
      '{"receiptVersion":999}\n',
      'utf8',
    );
    await expect(
      loadFindingViewModel({
        cwd: root,
        findingsDirectory: join(root, 'findings'),
        target: 'RULEREPLAY-9999',
      }),
    ).rejects.toThrow(/Unsupported RuleReplay receipt version/);
  });

  it('serves only on loopback with defensive headers and bounded routes', async () => {
    const viewer = await startFindingViewerServer({
      html: '<!doctype html><title>Finding</title>',
      port: 0,
    });
    try {
      expect(viewer.host).toBe('127.0.0.1');
      expect(viewer.url).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+\/$/,
      );
      const response = await fetch(viewer.url);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Finding');
      expect(
        response.headers.get('content-security-policy'),
      ).toContain("default-src 'none'");
      expect(
        response.headers.get('x-content-type-options'),
      ).toBe('nosniff');
      expect(
        response.headers.get(
          'cross-origin-resource-policy',
        ),
      ).toBe('same-origin');
      expect(
        response.headers.get('permissions-policy'),
      ).toContain('camera=()');

      const missing = await fetch(
        new URL('/receipt.json', viewer.url),
      );
      expect(missing.status).toBe(404);
      expect(await missing.text()).not.toContain(
        raceReceipt.lawId,
      );

      const rejected = await fetch(viewer.url, {
        method: 'POST',
      });
      expect(rejected.status).toBe(405);

      const foreignHostStatus = await new Promise<number>(
        (resolveStatus, rejectStatus) => {
          const foreignRequest = request(
            {
              hostname: viewer.host,
              port: viewer.port,
              path: '/',
              headers: {
                Host: 'viewer.example.test',
              },
            },
            foreignResponse => {
              foreignResponse.resume();
              resolveStatus(foreignResponse.statusCode ?? 0);
            },
          );
          foreignRequest.once('error', rejectStatus);
          foreignRequest.end();
        },
      );
      expect(foreignHostStatus).toBe(421);
    } finally {
      await viewer.close();
    }
  });

  it('rejects invalid viewer ports before binding', async () => {
    await expect(
      startFindingViewerServer({
        html: '<!doctype html>',
        port: 70_000,
      }),
    ).rejects.toThrow(/0 to 65535/);
  });

  it('loads, serves, and exports the complete project finding index', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-project-viewer-'),
    );
    const first = await writeFixtureFinding(
      root,
      raceReceipt,
    );
    await writeFixtureFinding(root, invariantReceipt);
    const project = await loadProjectViewModel({
      cwd: root,
      findingsDirectory: first.findingsDirectory,
    });

    expect(project.model.totals.findings).toBe(2);
    expect(project.findings).toHaveLength(2);
    const report = await writeProjectReport({
      project,
      outputDirectory: join(root, 'report'),
    });
    expect(await readFile(report.indexPath, 'utf8')).toContain(
      'Behavioural findings',
    );
    expect(report.findingPaths).toHaveLength(2);
    expect(
      await readFile(report.findingPaths[0]!, 'utf8'),
    ).toContain('../index.html');

    const opened = await createProjectViewer({
      cwd: root,
      findingsDirectory: first.findingsDirectory,
      port: 0,
      editor: process.execPath,
    });
    try {
      const index = await fetch(opened.viewer.url);
      expect(index.status).toBe(200);
      expect(await index.text()).toContain(
        'Behavioural findings',
      );
      const findingId =
        opened.project.findings[0]!.identity.findingId;
      const finding = await fetch(
        new URL(
          `/findings/${encodeURIComponent(findingId)}`,
          opened.viewer.url,
        ),
      );
      expect(finding.status).toBe(200);
      expect(await finding.text()).toContain(findingId);
    } finally {
      await opened.viewer.close();
    }
  });

  it('guards source opening with loopback origin, an unguessable token, and project-scoped paths', async () => {
    const root = await mkdtemp(
      join(tmpdir(), 'rulereplay-source-open-'),
    );
    await writeFile(
      join(root, 'source.txt'),
      'recorded source\n',
      'utf8',
    );
    const endpoint = '/__rulereplay/source';
    const token = 'test-token-with-sufficient-entropy';
    const viewer = await startFindingViewerServer({
      html: '<!doctype html><title>Finding</title>',
      port: 0,
      sourceAction: {
        endpoint,
        token,
        projectRoot: root,
        editor: process.execPath,
        locations: [
          {
            eventId: 'event-1',
            file: 'source.txt',
            line: 1,
          },
        ],
      },
    });
    try {
      const denied = await fetch(
        new URL(endpoint, viewer.url),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-RuleReplay-Token': 'wrong',
          },
          body: JSON.stringify({ eventId: 'event-1' }),
        },
      );
      expect(denied.status).toBe(403);

      const opened = await fetch(
        new URL(endpoint, viewer.url),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-RuleReplay-Token': token,
          },
          body: JSON.stringify({ eventId: 'event-1' }),
        },
      );
      expect(opened.status).toBe(204);

      const unknown = await fetch(
        new URL(endpoint, viewer.url),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-RuleReplay-Token': token,
          },
          body: JSON.stringify({ eventId: 'unknown' }),
        },
      );
      expect(unknown.status).toBe(404);
      expect(
        (await fetch(viewer.url)).headers.get(
          'content-security-policy',
        ),
      ).toContain("connect-src 'self'");
    } finally {
      await viewer.close();
    }
  });
});
