import {
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { createServer } from 'node:http';
import type {
  Server,
} from 'node:http';
import { spawn } from 'node:child_process';
import {
  basename,
  dirname,
  isAbsolute,
  extname,
  join,
  relative,
  resolve,
} from 'node:path';
import {
  RULEREPLAY_VERSION,
  EVIDENCE_BUNDLE_FILE,
  REPLAY_RESULT_FILE,
  REPLAY_SUCCESS_FILE,
  readEvidenceBundleManifest,
  readReceipt,
  readReplayResult,
  readReplaySuccess,
  stableParse,
  verifyEvidenceBundle,
} from '@rulereplay/core';
import {
  createProjectViewModel,
  createFindingViewModel,
} from '@rulereplay/view-model';
import type {
  FindingViewModel,
  BundleEvidenceInput,
  LoadedEvidenceFile,
  LoadedArtifactEvidence,
  ProjectFindingIssueView,
  ProjectViewModel,
  ReplayEvidenceInput,
  SourceLocationEvidence,
} from '@rulereplay/view-model';
import {
  renderFindingHtml,
  renderProjectHtml,
  viewerContentSecurityPolicy,
} from '@rulereplay/viewer';

const FINDING_ID = /^RULEREPLAY-\d{4,}$/;

const errorCode = (error: unknown): string | undefined =>
  error &&
  typeof error === 'object' &&
  'code' in error &&
  typeof error.code === 'string'
    ? error.code
    : undefined;

const pathKind = async (
  path: string,
): Promise<'file' | 'directory' | 'missing'> => {
  try {
    const information = await stat(path);
    if (information.isDirectory()) return 'directory';
    return information.isFile() ? 'file' : 'missing';
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 'missing';
    throw error;
  }
};

export interface FindingLocation {
  readonly receiptPath: string;
  readonly directory: string;
}

export const resolveFindingLocation = async (options: {
  readonly cwd: string;
  readonly findingsDirectory: string;
  readonly target: string;
}): Promise<FindingLocation> => {
  const target = options.target.trim();
  if (!target) {
    throw new Error('A RuleReplay finding id or receipt path is required.');
  }
  if (FINDING_ID.test(target)) {
    const directory = join(
      resolve(options.findingsDirectory),
      target,
    );
    return {
      directory,
      receiptPath: join(directory, 'receipt.json'),
    };
  }
  const looksLikePath =
    isAbsolute(target) ||
    target.startsWith('.') ||
    target.includes('/') ||
    target.includes('\\') ||
    target.endsWith('.json');
  if (!looksLikePath) {
    const safeId = basename(target);
    const directory = join(
      resolve(options.findingsDirectory),
      safeId,
    );
    return {
      directory,
      receiptPath: join(directory, 'receipt.json'),
    };
  }
  const direct = resolve(options.cwd, target);
  const kind = await pathKind(direct);
  if (kind === 'directory') {
    return {
      directory: direct,
      receiptPath: join(direct, 'receipt.json'),
    };
  }
  if (kind === 'file' || target.endsWith('.json')) {
    return {
      directory: dirname(direct),
      receiptPath: direct,
    };
  }
  throw new Error(`RuleReplay finding path not found: ${direct}`);
};

const loadSidecar = async (
  path: string,
): Promise<LoadedEvidenceFile> => {
  let source: string;
  try {
    source = await readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { status: 'missing', path };
    }
    throw error;
  }
  try {
    return {
      status: 'present',
      path,
      value: stableParse(source),
    };
  } catch (error) {
    return {
      status: 'invalid',
      path,
      error:
        error instanceof Error ? error.message : String(error),
    };
  }
};

const rawReceiptVersion = (source: string): number | undefined => {
  try {
    const value = JSON.parse(source) as unknown;
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'receiptVersion' in value &&
      typeof value.receiptVersion === 'number'
    ) {
      return value.receiptVersion;
    }
  } catch {
    // readReceipt returns the authoritative validation error.
  }
  return undefined;
};

const loadReplayFile = async (
  path: string,
  read: (
    path: string,
  ) => Promise<
    Awaited<
      ReturnType<typeof readReplayResult>
    > | Awaited<ReturnType<typeof readReplaySuccess>>
  >,
): Promise<ReplayEvidenceInput> => {
  try {
    return {
      status: 'present',
      path,
      value: await read(path),
    };
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { status: 'missing', path };
    }
    return {
      status: 'invalid',
      path,
      error:
        error instanceof Error ? error.message : String(error),
    };
  }
};

const loadReplayEvidence = async (
  directory: string,
): Promise<ReplayEvidenceInput> => {
  const resultPath = join(
    directory,
    REPLAY_RESULT_FILE,
  );
  const result = await loadReplayFile(
    resultPath,
    readReplayResult,
  );
  if (result.status !== 'missing') return result;
  return loadReplayFile(
    join(directory, REPLAY_SUCCESS_FILE),
    readReplaySuccess,
  );
};

const loadBundleEvidence = async (
  directory: string,
  receipt: Awaited<ReturnType<typeof readReceipt>>,
): Promise<BundleEvidenceInput> => {
  const path = join(directory, EVIDENCE_BUNDLE_FILE);
  try {
    const value = await readEvidenceBundleManifest(path);
    return {
      status: 'present',
      path,
      value,
      verification: await verifyEvidenceBundle({
        directory,
        receipt,
        manifest: value,
      }),
    };
  } catch (error) {
    const cause =
      error &&
      typeof error === 'object' &&
      'cause' in error
        ? error.cause
        : undefined;
    if (
      errorCode(error) === 'ENOENT' ||
      errorCode(cause) === 'ENOENT'
    ) {
      return { status: 'missing', path };
    }
    return {
      status: 'invalid',
      path,
      error:
        error instanceof Error ? error.message : String(error),
    };
  }
};

const artifactMediaType = (
  path: string,
  recorded?: string,
): string | undefined => {
  if (
    recorded &&
    [
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/json',
      'text/plain',
    ].includes(recorded)
  ) {
    return recorded;
  }
  return {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.log': 'text/plain',
  }[extname(path).toLowerCase()];
};

const loadFindingArtifacts = async (options: {
  readonly cwd: string;
  readonly receipt: Awaited<ReturnType<typeof readReceipt>>;
}): Promise<readonly LoadedArtifactEvidence[]> => {
  const root = resolve(options.cwd);
  const loaded: LoadedArtifactEvidence[] = [];
  let totalBytes = 0;
  for (const artifact of options.receipt.evidence.artifacts) {
    const candidate = isAbsolute(artifact.path)
      ? resolve(artifact.path)
      : resolve(root, artifact.path);
    const pathFromRoot = relative(root, candidate);
    if (
      pathFromRoot === '..' ||
      pathFromRoot.startsWith('../') ||
      isAbsolute(pathFromRoot)
    ) {
      loaded.push({
        id: artifact.id,
        status: 'unavailable',
        path: artifact.path,
        error:
          'The artifact path is outside the RuleReplay project.',
      });
      continue;
    }
    const mediaType = artifactMediaType(
      candidate,
      artifact.mediaType,
    );
    if (!mediaType) {
      loaded.push({
        id: artifact.id,
        status: 'unavailable',
        path: artifact.path,
        error:
          'This artifact media type is not embedded by the viewer.',
      });
      continue;
    }
    try {
      const information = await stat(candidate);
      if (!information.isFile()) {
        throw new Error(
          'The artifact path does not refer to a file.',
        );
      }
      if (
        information.size > 10 * 1_024 * 1_024 ||
        totalBytes + information.size >
          25 * 1_024 * 1_024
      ) {
        loaded.push({
          id: artifact.id,
          status: 'unavailable',
          path: artifact.path,
          mediaType,
          error:
            'The artifact exceeds the viewer embedding limit.',
        });
        continue;
      }
      const body = await readFile(candidate);
      totalBytes += body.byteLength;
      const actualHash = createHash('sha256')
        .update(body)
        .digest('hex');
      if (
        artifact.sha256 &&
        artifact.sha256 !== actualHash
      ) {
        loaded.push({
          id: artifact.id,
          status: 'modified',
          path: artifact.path,
          mediaType,
          error:
            'The artifact bytes do not match the receipt hash.',
        });
        continue;
      }
      if (mediaType.startsWith('image/')) {
        loaded.push({
          id: artifact.id,
          status: 'present',
          path: artifact.path,
          mediaType,
          dataUrl: `data:${mediaType};base64,${body.toString(
            'base64',
          )}`,
        });
        continue;
      }
      loaded.push({
        id: artifact.id,
        status: 'present',
        path: artifact.path,
        mediaType,
        text: body.toString('utf8'),
      });
    } catch (error) {
      loaded.push({
        id: artifact.id,
        status:
          errorCode(error) === 'ENOENT'
            ? 'missing'
            : 'unavailable',
        path: artifact.path,
        ...(mediaType ? { mediaType } : {}),
        error:
          errorCode(error) === 'ENOENT'
            ? 'The receipt references this artifact, but the file is missing.'
            : error instanceof Error
              ? error.message
              : String(error),
      });
    }
  }
  return loaded;
};

export const loadFindingViewModel = async (options: {
  readonly cwd: string;
  readonly findingsDirectory: string;
  readonly target: string;
}): Promise<FindingViewModel> => {
  const location = await resolveFindingLocation(options);
  const receiptSource = await readFile(
    location.receiptPath,
    'utf8',
  );
  const receipt = await readReceipt(location.receiptPath);
  const [
    world,
    observations,
    history,
    replay,
    bundle,
    artifacts,
  ] =
    await Promise.all([
      loadSidecar(join(location.directory, 'world.json')),
      loadSidecar(
        join(location.directory, 'observations.json'),
      ),
      loadSidecar(join(location.directory, 'history.json')),
      loadReplayEvidence(location.directory),
      loadBundleEvidence(location.directory, receipt),
      loadFindingArtifacts({
        cwd: options.cwd,
        receipt,
      }),
    ]);
  return createFindingViewModel({
    receipt,
    rawReceiptVersion:
      rawReceiptVersion(receiptSource) ??
      receipt.receiptVersion,
    receiptPath: location.receiptPath,
    files: {
      world,
      observations,
      history,
    },
    replay,
    bundle,
    artifacts,
    currentEnvironment: {
      node: process.version,
      ruleReplayVersion: RULEREPLAY_VERSION,
    },
  });
};

export interface LoadedProjectViewModel {
  readonly model: ProjectViewModel;
  readonly findings: readonly FindingViewModel[];
}

export const loadProjectViewModel = async (options: {
  readonly cwd: string;
  readonly findingsDirectory: string;
}): Promise<LoadedProjectViewModel> => {
  const entries = await readdir(
    resolve(options.findingsDirectory),
    {
      withFileTypes: true,
      encoding: 'utf8',
    },
  ).catch(error => {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  });
  const targets = entries
    .filter(
      entry =>
        entry.isDirectory() && FINDING_ID.test(entry.name),
    )
    .map(entry => entry.name)
    .sort();
  const loaded = await Promise.all(
    targets.map(async target => {
      try {
        return {
          target,
          model: await loadFindingViewModel({
            ...options,
            target,
          }),
        } as const;
      } catch (error) {
        return {
          target,
          issue: {
            target,
            message:
              error instanceof Error
                ? error.message
                : String(error),
          } satisfies ProjectFindingIssueView,
        } as const;
      }
    }),
  );
  const findings: FindingViewModel[] = [];
  const issues: ProjectFindingIssueView[] = [];
  for (const item of loaded) {
    if ('model' in item && item.model) {
      findings.push(item.model);
    } else if ('issue' in item && item.issue) {
      issues.push(item.issue);
    }
  }
  return {
    findings,
    model: createProjectViewModel({
      findings,
      issues,
    }),
  };
};

export const writeFindingReport = async (options: {
  readonly model: FindingViewModel;
  readonly output: string;
}): Promise<string> => {
  const output = resolve(options.output);
  await mkdir(dirname(output), {
    recursive: true,
    mode: 0o700,
  });
  const html = renderFindingHtml(options.model, {
    mode: 'static',
  });
  await writeFile(output, html, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return output;
};

export const writeProjectReport = async (options: {
  readonly project: LoadedProjectViewModel;
  readonly outputDirectory: string;
}): Promise<{
  readonly directory: string;
  readonly indexPath: string;
  readonly findingPaths: readonly string[];
}> => {
  const directory = resolve(options.outputDirectory);
  const findingsDirectory = join(directory, 'findings');
  await mkdir(findingsDirectory, {
    recursive: true,
    mode: 0o700,
  });
  const findingPaths = await Promise.all(
    options.project.findings.map(async finding => {
      const output = join(
        findingsDirectory,
        `${finding.identity.findingId}.html`,
      );
      await writeFile(
        output,
        renderFindingHtml(finding, {
          mode: 'static',
          backHref: '../index.html',
        }),
        {
          encoding: 'utf8',
          mode: 0o600,
        },
      );
      return output;
    }),
  );
  const indexPath = join(directory, 'index.html');
  await writeFile(
    indexPath,
    renderProjectHtml(options.project.model, {
      mode: 'static',
      findingHref: findingId =>
        `findings/${encodeURIComponent(findingId)}.html`,
    }),
    {
      encoding: 'utf8',
      mode: 0o600,
    },
  );
  return {
    directory,
    indexPath,
    findingPaths,
  };
};

export interface FindingViewerServer {
  readonly url: string;
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly server: Server;
  close(): Promise<void>;
}

interface SourceActionServerOptions {
  readonly endpoint: string;
  readonly token: string;
  readonly projectRoot: string;
  readonly locations: readonly SourceLocationEvidence[];
  readonly editor?: string;
}

const serverErrorPage = (
  status: number,
  message: string,
): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${String(
    status,
  )}</title><body><h1>${String(status)}</h1><p>${message}</p></body></html>`;

const safeTokenMatch = (
  expected: string,
  received: string | undefined,
): boolean => {
  if (!received) return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const receivedBytes = Buffer.from(received, 'utf8');
  return (
    expectedBytes.length === receivedBytes.length &&
    timingSafeEqual(expectedBytes, receivedBytes)
  );
};

const sourcePath = async (
  projectRoot: string,
  location: SourceLocationEvidence,
): Promise<string> => {
  const root = resolve(projectRoot);
  const candidate = isAbsolute(location.file)
    ? resolve(location.file)
    : resolve(root, location.file);
  const pathFromRoot = relative(root, candidate);
  if (
    pathFromRoot === '..' ||
    pathFromRoot.startsWith('../') ||
    isAbsolute(pathFromRoot)
  ) {
    throw new Error(
      'The recorded source location is outside the RuleReplay project.',
    );
  }
  const information = await stat(candidate);
  if (!information.isFile()) {
    throw new Error(
      'The recorded source location does not refer to a file.',
    );
  }
  return candidate;
};

const editorInvocation = (
  path: string,
  location: SourceLocationEvidence,
  configuredEditor?: string,
): {
  readonly command: string;
  readonly args: readonly string[];
} => {
  const editor =
    configuredEditor ??
    process.env.RULEREPLAY_EDITOR?.trim();
  const line = location.line ?? 1;
  const column = location.column ?? 1;
  if (editor) {
    if (
      editor.includes('\0') ||
      editor.includes('\n') ||
      editor.includes('\r')
    ) {
      throw new Error(
        'RULEREPLAY_EDITOR must name one executable.',
      );
    }
    const name = basename(editor).toLowerCase();
    if (
      [
        'code',
        'code-insiders',
        'codium',
        'cursor',
      ].includes(name)
    ) {
      return {
        command: editor,
        args: [
          '--goto',
          `${path}:${String(line)}:${String(column)}`,
        ],
      };
    }
    if (name === 'zed' || name === 'subl') {
      return {
        command: editor,
        args: [
          `${path}:${String(line)}:${String(column)}`,
        ],
      };
    }
    if (
      name === 'idea' ||
      name === 'webstorm' ||
      name === 'phpstorm'
    ) {
      return {
        command: editor,
        args: ['--line', String(line), path],
      };
    }
    return { command: editor, args: [path] };
  }
  if (process.platform === 'darwin') {
    return { command: 'open', args: ['-t', path] };
  }
  if (process.platform === 'win32') {
    return {
      command: 'cmd',
      args: ['/c', 'start', '', path],
    };
  }
  return { command: 'xdg-open', args: [path] };
};

const openSourceLocation = async (options: {
  readonly projectRoot: string;
  readonly location: SourceLocationEvidence;
  readonly editor?: string;
}): Promise<void> => {
  const path = await sourcePath(
    options.projectRoot,
    options.location,
  );
  const invocation = editorInvocation(
    path,
    options.location,
    options.editor,
  );
  await new Promise<void>((resolveSpawn, rejectSpawn) => {
    const child = spawn(
      invocation.command,
      [...invocation.args],
      {
        detached: process.platform !== 'win32',
        shell: false,
        stdio: 'ignore',
      },
    );
    child.once('error', rejectSpawn);
    child.once('spawn', () => {
      child.unref();
      resolveSpawn();
    });
  });
};

const readJsonRequest = async (
  request: import('node:http').IncomingMessage,
): Promise<unknown> =>
  new Promise<unknown>((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    request.on('data', (chunk: Buffer | string) => {
      const value = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk);
      bytes += value.byteLength;
      if (bytes > 4_096) {
        rejectBody(
          Object.assign(
            new Error(
              'Source-open requests are limited to 4096 bytes.',
            ),
            { code: 'PAYLOAD_TOO_LARGE' },
          ),
        );
        request.resume();
        return;
      }
      chunks.push(value);
    });
    request.once('end', () => {
      if (bytes > 4_096) return;
      try {
        resolveBody(
          JSON.parse(Buffer.concat(chunks).toString('utf8')),
        );
      } catch {
        rejectBody(new Error('Expected a JSON request body.'));
      }
    });
    request.once('error', rejectBody);
  });

export const startFindingViewerServer = async (options: {
  readonly html: string;
  readonly port?: number;
  readonly pages?: Readonly<Record<string, string>>;
  readonly sourceAction?: SourceActionServerOptions;
  readonly sourceActions?: readonly SourceActionServerOptions[];
}): Promise<FindingViewerServer> => {
  const requestedPort = options.port ?? 4173;
  if (
    !Number.isInteger(requestedPort) ||
    requestedPort < 0 ||
    requestedPort > 65_535
  ) {
    throw new Error(
      `RuleReplay Viewer port must be an integer from 0 to 65535; received ${String(
        requestedPort,
      )}.`,
    );
  }
  const configuredSourceActions = [
    ...(options.sourceActions ?? []),
    ...(options.sourceAction
      ? [options.sourceAction]
      : []),
  ];
  const sourceRoutes = new Map(
    configuredSourceActions.map(action => [
      action.endpoint,
      {
        action,
        locations: new Map(
          action.locations.map(location => [
            location.eventId,
            location,
          ]),
        ),
      },
    ]),
  );
  const server = createServer((request, response) => {
    const method = request.method ?? 'GET';
    const url = new URL(
      request.url ?? '/',
      'http://127.0.0.1',
    );
    const headers = {
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        viewerContentSecurityPolicy({
          local: sourceRoutes.size > 0,
        }),
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy':
        'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    };
    const localPort = request.socket.localPort;
    const expectedHost =
      localPort === undefined
        ? undefined
        : `127.0.0.1:${String(localPort)}`;
    const expectedOrigin =
      expectedHost === undefined
        ? undefined
        : `http://${expectedHost}`;
    const host = request.headers.host?.toLowerCase();
    const fetchSite = request.headers['sec-fetch-site'];
    const origin = request.headers.origin;
    if (
      !expectedHost ||
      host !== expectedHost ||
      (origin !== undefined &&
        origin !== expectedOrigin) ||
      (fetchSite !== undefined &&
        fetchSite !== 'none' &&
        fetchSite !== 'same-origin')
    ) {
      response.writeHead(421, {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
      });
      response.end(
        method === 'HEAD'
          ? undefined
          : serverErrorPage(
              421,
              'Loopback origin validation failed.',
            ),
      );
      return;
    }
    const sourceRoute = sourceRoutes.get(url.pathname);
    if (sourceRoute) {
      if (method !== 'POST') {
        response.writeHead(405, {
          ...headers,
          Allow: 'POST',
          'Content-Type': 'application/json; charset=utf-8',
        });
        response.end(
          JSON.stringify({ error: 'Method not allowed.' }),
        );
        return;
      }
      if (
        request.headers['content-type']
          ?.split(';', 1)[0]
          ?.trim()
          .toLowerCase() !== 'application/json'
      ) {
        response.writeHead(415, {
          ...headers,
          'Content-Type': 'application/json; charset=utf-8',
        });
        response.end(
          JSON.stringify({
            error: 'Expected application/json.',
          }),
        );
        return;
      }
      const receivedToken =
        typeof request.headers['x-rulereplay-token'] ===
        'string'
          ? request.headers['x-rulereplay-token']
          : undefined;
      if (
        !safeTokenMatch(
          sourceRoute.action.token,
          receivedToken,
        )
      ) {
        response.writeHead(403, {
          ...headers,
          'Content-Type': 'application/json; charset=utf-8',
        });
        response.end(
          JSON.stringify({ error: 'Invalid source token.' }),
        );
        return;
      }
      void readJsonRequest(request)
        .then(async body => {
          const eventId =
            body &&
            typeof body === 'object' &&
            !Array.isArray(body) &&
            'eventId' in body &&
            typeof body.eventId === 'string'
              ? body.eventId
              : undefined;
          const location = eventId
            ? sourceRoute.locations.get(eventId)
            : undefined;
          if (!location) {
            response.writeHead(404, {
              ...headers,
              'Content-Type':
                'application/json; charset=utf-8',
            });
            response.end(
              JSON.stringify({
                error:
                  'Recorded source location not found.',
              }),
            );
            return;
          }
          await openSourceLocation({
            projectRoot: sourceRoute.action.projectRoot,
            location,
            ...(sourceRoute.action.editor
              ? { editor: sourceRoute.action.editor }
              : {}),
          });
          response.writeHead(204, headers);
          response.end();
        })
        .catch((error: unknown) => {
          const status =
            errorCode(error) === 'PAYLOAD_TOO_LARGE'
              ? 413
              : 400;
          response.writeHead(status, {
            ...headers,
            'Content-Type':
              'application/json; charset=utf-8',
          });
          response.end(
            JSON.stringify({
              error:
                error instanceof Error
                  ? error.message
                  : String(error),
            }),
          );
        });
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, {
        ...headers,
        Allow: 'GET, HEAD',
        'Content-Type': 'text/html; charset=utf-8',
      });
      response.end(
        method === 'HEAD'
          ? undefined
          : serverErrorPage(405, 'Method not allowed.'),
      );
      return;
    }
    const page =
      url.pathname === '/' ||
      url.pathname === '/index.html'
        ? options.html
        : options.pages?.[url.pathname];
    if (page === undefined) {
      response.writeHead(404, {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
      });
      response.end(
        method === 'HEAD'
          ? undefined
          : serverErrorPage(404, 'Finding page not found.'),
      );
      return;
    }
    response.writeHead(200, {
      ...headers,
      'Content-Type': 'text/html; charset=utf-8',
    });
    response.end(method === 'HEAD' ? undefined : page);
  });
  await new Promise<void>((resolveListening, rejectListening) => {
    const reject = (error: Error): void => {
      server.off('listening', resolveListening);
      rejectListening(error);
    };
    server.once('error', reject);
    server.once('listening', () => {
      server.off('error', reject);
      resolveListening();
    });
    server.listen(requestedPort, '127.0.0.1');
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error(
      'RuleReplay Viewer could not determine its loopback address.',
    );
  }
  const port = address.port;
  let closed = false;
  return {
    url: `http://127.0.0.1:${String(port)}/`,
    host: '127.0.0.1',
    port,
    server,
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close(error => {
          if (error && errorCode(error) !== 'ERR_SERVER_NOT_RUNNING') {
            rejectClose(error);
            return;
          }
          resolveClose();
        });
      });
    },
  };
};

export const openDefaultBrowser = async (
  url: string,
): Promise<void> => {
  const command =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'cmd'
        : 'xdg-open';
  const args =
    process.platform === 'win32'
      ? ['/c', 'start', '', url]
      : [url];
  await new Promise<void>((resolveSpawn, rejectSpawn) => {
    const child = spawn(command, args, {
      detached: process.platform !== 'win32',
      shell: false,
      stdio: 'ignore',
    });
    child.once('error', rejectSpawn);
    child.once('spawn', () => {
      child.unref();
      resolveSpawn();
    });
  });
};

export const waitForViewerShutdown = async (
  viewer: FindingViewerServer,
): Promise<void> => {
  await new Promise<void>(resolveShutdown => {
    const shutdown = (): void => {
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      resolveShutdown();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    viewer.server.once('close', shutdown);
  });
};

export const createFindingViewer = async (options: {
  readonly cwd: string;
  readonly findingsDirectory: string;
  readonly target: string;
  readonly port?: number;
  readonly editor?: string;
}): Promise<{
  readonly model: FindingViewModel;
  readonly viewer: FindingViewerServer;
}> => {
  const model = await loadFindingViewModel(options);
  const sourceAction = {
    endpoint: '/__rulereplay/source',
    token: randomBytes(32).toString('base64url'),
  };
  const html = renderFindingHtml(model, {
    mode: 'local',
    sourceAction,
  });
  const viewer = await startFindingViewerServer({
    html,
    port: options.port,
    sourceAction: {
      ...sourceAction,
      projectRoot: options.cwd,
      locations: model.evidence.sourceLocations,
      ...(options.editor
        ? { editor: options.editor }
        : {}),
    },
  });
  return { model, viewer };
};

export const createProjectViewer = async (options: {
  readonly cwd: string;
  readonly findingsDirectory: string;
  readonly port?: number;
  readonly editor?: string;
}): Promise<{
  readonly project: LoadedProjectViewModel;
  readonly viewer: FindingViewerServer;
}> => {
  const project = await loadProjectViewModel(options);
  const sourceActions: SourceActionServerOptions[] = [];
  const pages: Record<string, string> = {};
  for (const finding of project.findings) {
    const encodedId = encodeURIComponent(
      finding.identity.findingId,
    );
    const endpoint = `/__rulereplay/source/${encodedId}`;
    const sourceAction = {
      endpoint,
      token: randomBytes(32).toString('base64url'),
    };
    pages[`/findings/${encodedId}`] =
      renderFindingHtml(finding, {
        mode: 'local',
        backHref: '/',
        sourceAction,
      });
    sourceActions.push({
      ...sourceAction,
      projectRoot: options.cwd,
      locations: finding.evidence.sourceLocations,
      ...(options.editor
        ? { editor: options.editor }
        : {}),
    });
  }
  const html = renderProjectHtml(project.model, {
    mode: 'local',
    findingHref: findingId =>
      `/findings/${encodeURIComponent(findingId)}`,
  });
  const viewer = await startFindingViewerServer({
    html,
    pages,
    sourceActions,
    port: options.port,
  });
  return { project, viewer };
};
