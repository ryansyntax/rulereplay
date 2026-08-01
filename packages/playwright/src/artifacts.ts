import {
  createHash,
} from 'node:crypto';
import {
  mkdir,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type {
  BrowserArtifact,
  BrowserExecution,
  BrowserLogEntry,
  PendingBrowserArtifact,
} from './types.js';

const HEADER_CREDENTIAL =
  /(\b(?:authorization|cookie|set-cookie)\b\s*[:=]\s*)[^\r\n]+/gi;
const NAMED_CREDENTIAL =
  /(\b(?:password|passwd|token|secret|api[_-]?key|private[_-]?key)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const QUERY_CREDENTIAL =
  /([?&](?:access_token|api_key|password|secret|token)=)[^&#\s]+/gi;
const BEARER_CREDENTIAL =
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;

export const redactBrowserLogMessage = (
  message: string,
): string =>
  message
    .replace(HEADER_CREDENTIAL, '$1[REDACTED]')
    .replace(NAMED_CREDENTIAL, '$1[REDACTED]')
    .replace(QUERY_CREDENTIAL, '$1[REDACTED]')
    .replace(BEARER_CREDENTIAL, 'Bearer [REDACTED]');

export const redactBrowserLogEntry = (
  entry: BrowserLogEntry,
): BrowserLogEntry => ({
  ...entry,
  message: redactBrowserLogMessage(entry.message),
});

export const safeArtifactSegment = (
  value: string,
): string => {
  const safe = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return safe || 'artifact';
};

const artifactFileName = (
  execution: BrowserExecution,
  artifact: PendingBrowserArtifact,
  index: number,
): string =>
  [
    safeArtifactSegment(execution.runContext.lawId),
    String(execution.runContext.seed),
    String(execution.runContext.run),
    String(index + 1).padStart(2, '0'),
    safeArtifactSegment(artifact.name),
  ].join('-') + `.${safeArtifactSegment(artifact.extension)}`;

export const writePendingArtifacts = async (
  execution: BrowserExecution,
): Promise<BrowserArtifact[]> => {
  if (execution.pendingArtifacts.length === 0) return [];
  const directory = resolve(execution.artifactsDirectory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const written: BrowserArtifact[] = [];
  for (
    let index = 0;
    index < execution.pendingArtifacts.length;
    index += 1
  ) {
    const artifact = execution.pendingArtifacts[index];
    if (!artifact) continue;
    const path = join(
      directory,
      artifactFileName(execution, artifact, index),
    );
    await writeFile(path, artifact.content, {
      mode: 0o600,
    });
    const content =
      typeof artifact.content === 'string'
        ? Buffer.from(artifact.content, 'utf8')
        : artifact.content;
    const extension = artifact.extension.toLowerCase();
    const mediaType =
      extension === 'png'
        ? 'image/png'
        : extension === 'jpg' ||
            extension === 'jpeg'
          ? 'image/jpeg'
          : extension === 'webp'
            ? 'image/webp'
            : extension === 'json'
              ? 'application/json'
              : 'text/plain';
    written.push({
      type: artifact.type,
      name: artifact.name,
      path,
      mediaType,
      sha256: createHash('sha256')
        .update(content)
        .digest('hex'),
    });
  }
  execution.artifacts.push(...written);
  execution.pendingArtifacts.length = 0;
  return written;
};

export const queueBrowserArtifact = (
  execution: BrowserExecution,
  artifact: PendingBrowserArtifact,
): void => {
  execution.pendingArtifacts.push(artifact);
};
