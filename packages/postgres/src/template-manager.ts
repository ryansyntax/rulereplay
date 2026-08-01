import {
  chmod,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import {
  RuleReplayConfigurationError,
  contentHash,
} from '@rulereplay/core';
import type {
  DeterministicCache,
  UnknownRecord,
} from '@rulereplay/core';
import {
  createDatabaseTemplate,
} from './lifecycle.js';
import {
  assertSafeIdentifier,
} from './identifiers.js';
import type {
  CreateDisposableDatabaseOptions,
  DisposableDatabaseTemplate,
} from './lifecycle.js';
import type {
  DisposableDatabase,
} from './types.js';

export const DATABASE_TEMPLATE_MANIFEST_VERSION = 1 as const;
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const MAX_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000;
const TEMPLATE_KEY = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const SHA_256 = /^[a-f0-9]{64}$/;
const MAX_TEMPLATE_KEY_LENGTH = 64;
const MAX_IDENTITY_LENGTH = 256;

export interface DatabaseTemplateManifest {
  readonly version: 1;
  readonly id: string;
  readonly key: string;
  readonly fingerprint: string;
  readonly sourceFingerprint: string;
  readonly databaseName: string;
  readonly migrationHash: string;
  readonly schemaHash?: string;
  readonly configurationHash: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly owner: {
    readonly managerId: string;
    readonly processId: number;
  };
}

export interface DatabaseTemplateManagerOptions {
  directory?: string;
  maxTemplates?: number;
  maxAgeMs?: number;
  now?: () => Date;
  managerId?: string;
  cache?: DeterministicCache;
}

export interface AcquireDatabaseTemplateOptions
  extends Omit<
    CreateDisposableDatabaseOptions,
    'name' | 'template' | 'metadata'
  > {
  key: string;
  /**
   * Credential-free identity for the PostgreSQL server or schema source.
   */
  sourceFingerprint: string;
  migrationHash: string;
  schemaHash?: string;
  configuration?: unknown;
  migrate: (
    database: DisposableDatabase,
  ) => Promise<void>;
}

export interface DatabaseTemplateCloneOptions {
  name?: string;
  prefix?: string;
  metadata?: Record<string, unknown>;
}

export interface ManagedDatabaseTemplate {
  readonly manifest: DatabaseTemplateManifest;
  readonly manifestPath: string;
  readonly reused: boolean;
  clone(
    options?: DatabaseTemplateCloneOptions,
  ): Promise<DisposableDatabase>;
  release(): Promise<void>;
}

interface ManagedEntry {
  readonly template: DisposableDatabaseTemplate;
  readonly manifest: DatabaseTemplateManifest;
  readonly manifestPath: string;
  leases: number;
  lastUsedAt: number;
  state: 'ready' | 'disposing';
}

const positiveInteger = (
  value: number,
  field: string,
): number => {
  if (!Number.isInteger(value) || value < 1) {
    throw new RuleReplayConfigurationError(
      `${field} must be a positive integer.`,
    );
  }
  return value;
};

const managerNow = (
  clock: (() => Date) | undefined,
): Date => {
  const value = clock?.() ?? new Date();
  if (Number.isNaN(value.getTime())) {
    throw new RuleReplayConfigurationError(
      'Database template manager clock returned an invalid date.',
    );
  }
  return value;
};

const validateSourceFingerprint = (value: string): void => {
  if (
    !value.trim() ||
    value.trim() !== value ||
    value.length > MAX_IDENTITY_LENGTH ||
    value.includes('://') ||
    value.includes('@')
  ) {
    throw new RuleReplayConfigurationError(
      'Template sourceFingerprint must be a visible credential-free identity, not a connection string.',
    );
  }
};

const validateManagerId = (value: string): void => {
  if (
    !value.trim() ||
    value.trim() !== value ||
    value.length > MAX_IDENTITY_LENGTH ||
    value.includes('://') ||
    value.includes('@')
  ) {
    throw new RuleReplayConfigurationError(
      'Database template managerId must be a visible credential-free identity.',
    );
  }
};

const templateFingerprint = (input: {
  key: string;
  sourceFingerprint: string;
  migrationHash: string;
  schemaHash?: string;
  configurationHash: string;
}): string =>
  contentHash({
    formatVersion:
      DATABASE_TEMPLATE_MANIFEST_VERSION,
    key: input.key,
    sourceFingerprint: input.sourceFingerprint,
    migrationHash: input.migrationHash,
    schemaHash: input.schemaHash,
    configurationHash: input.configurationHash,
  });

const manifestPath = (
  directory: string,
  key: string,
  fingerprint: string,
  databaseName: string,
): string =>
  join(
    directory,
    `${key}-${fingerprint.slice(0, 16)}-${databaseName}.json`,
  );

const isMissingFileError = (
  error: unknown,
): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT',
  );

const deleteFileIfPresent = async (
  path: string,
): Promise<void> => {
  await unlink(path).catch(error => {
    if (!isMissingFileError(error)) throw error;
  });
};

const writeManifest = async (
  path: string,
  manifest: DatabaseTemplateManifest,
): Promise<void> => {
  const directory = dirname(path);
  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });
  await chmod(directory, 0o700);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      `${JSON.stringify(manifest, null, 2)}\n`,
      {
        encoding: 'utf8',
        mode: 0o600,
      },
    );
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
};

const manifestRecord = (
  manifest: DatabaseTemplateManifest,
): UnknownRecord => ({
  version: manifest.version,
  id: manifest.id,
  key: manifest.key,
  fingerprint: manifest.fingerprint,
  sourceFingerprint: manifest.sourceFingerprint,
  databaseName: manifest.databaseName,
  migrationHash: manifest.migrationHash,
  ...(manifest.schemaHash
    ? { schemaHash: manifest.schemaHash }
    : {}),
  configurationHash: manifest.configurationHash,
  createdAt: manifest.createdAt,
  expiresAt: manifest.expiresAt,
  owner: { ...manifest.owner },
});

export const readDatabaseTemplateManifest = async (
  path: string,
): Promise<DatabaseTemplateManifest> => {
  let value: unknown;
  try {
    value = JSON.parse(
      await readFile(resolve(path), 'utf8'),
    ) as unknown;
  } catch (error) {
    throw new RuleReplayConfigurationError(
      `Invalid database template manifest JSON at "${resolve(path)}".`,
      { cause: error },
    );
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: root must be an object.',
    );
  }
  const manifest = value as Record<string, unknown>;
  if (
    manifest.version !==
    DATABASE_TEMPLATE_MANIFEST_VERSION
  ) {
    throw new RuleReplayConfigurationError(
      `Unsupported database template manifest version: ${String(manifest.version)}.`,
    );
  }
  const allowedKeys = new Set([
    'version',
    'id',
    'key',
    'fingerprint',
    'sourceFingerprint',
    'databaseName',
    'migrationHash',
    'schemaHash',
    'configurationHash',
    'createdAt',
    'expiresAt',
    'owner',
  ]);
  const unknownKey = Object.keys(manifest).find(
    key => !allowedKeys.has(key),
  );
  if (unknownKey) {
    throw new RuleReplayConfigurationError(
      `Invalid database template manifest: unexpected field "${unknownKey}".`,
    );
  }
  for (const key of [
    'id',
    'key',
    'fingerprint',
    'sourceFingerprint',
    'databaseName',
    'migrationHash',
    'configurationHash',
    'createdAt',
    'expiresAt',
  ]) {
    if (
      typeof manifest[key] !== 'string' ||
      (manifest[key] as string).length === 0
    ) {
      throw new RuleReplayConfigurationError(
        `Invalid database template manifest: ${key} must be a non-empty string.`,
      );
    }
  }
  const owner =
    manifest.owner &&
    typeof manifest.owner === 'object' &&
    !Array.isArray(manifest.owner)
      ? (manifest.owner as Record<string, unknown>)
      : undefined;
  if (
    !owner ||
    typeof owner.managerId !== 'string' ||
    !Number.isInteger(owner.processId) ||
    (owner.processId as number) < 0 ||
    Object.keys(owner).some(
      key =>
        key !== 'managerId' && key !== 'processId',
    )
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: owner is malformed.',
    );
  }
  if (
    manifest.schemaHash !== undefined &&
    (typeof manifest.schemaHash !== 'string' ||
      manifest.schemaHash.length === 0)
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: schemaHash must be a non-empty string when present.',
    );
  }
  if (
    !TEMPLATE_KEY.test(manifest.key as string) ||
    (manifest.key as string).length >
      MAX_TEMPLATE_KEY_LENGTH
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: key is malformed.',
    );
  }
  validateSourceFingerprint(
    manifest.sourceFingerprint as string,
  );
  validateManagerId(owner.managerId);
  assertSafeIdentifier(
    manifest.databaseName as string,
    'Template database name',
  );
  if (
    !SHA_256.test(manifest.fingerprint as string) ||
    !SHA_256.test(
      manifest.configurationHash as string,
    )
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: fingerprints must be SHA-256 values.',
    );
  }
  if (
    Number.isNaN(
      Date.parse(manifest.createdAt as string),
    ) ||
    Number.isNaN(Date.parse(manifest.expiresAt as string))
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: timestamps are malformed.',
    );
  }
  if (
    Date.parse(manifest.expiresAt as string) <=
    Date.parse(manifest.createdAt as string)
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: expiresAt must follow createdAt.',
    );
  }
  const expectedFingerprint = templateFingerprint({
    key: manifest.key as string,
    sourceFingerprint:
      manifest.sourceFingerprint as string,
    migrationHash: manifest.migrationHash as string,
    schemaHash: manifest.schemaHash as
      | string
      | undefined,
    configurationHash:
      manifest.configurationHash as string,
  });
  if (
    manifest.fingerprint !== expectedFingerprint ||
    manifest.id !==
      `TEMPLATE-${expectedFingerprint
        .slice(0, 16)
        .toUpperCase()}`
  ) {
    throw new RuleReplayConfigurationError(
      'Invalid database template manifest: fingerprint or id does not match its contents.',
    );
  }
  return Object.freeze({
    ...(manifest as unknown as DatabaseTemplateManifest),
    owner: Object.freeze({
      managerId: owner.managerId,
      processId: owner.processId as number,
    }),
  });
};

export class DatabaseTemplateManager {
  readonly directory: string;
  readonly maxTemplates: number;
  readonly maxAgeMs: number;
  readonly managerId: string;
  private readonly entries = new Map<string, ManagedEntry>();
  private operation = Promise.resolve();
  private closed = false;

  constructor(
    private readonly options: DatabaseTemplateManagerOptions = {},
  ) {
    this.directory = resolve(
      options.directory ??
        '.rulereplay/postgres-templates',
    );
    this.maxTemplates = positiveInteger(
      options.maxTemplates ?? 4,
      'Database template maxTemplates',
    );
    this.maxAgeMs =
      options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    if (
      !Number.isFinite(this.maxAgeMs) ||
      this.maxAgeMs < 1 ||
      this.maxAgeMs > MAX_MAX_AGE_MS
    ) {
      throw new RuleReplayConfigurationError(
        'Database template maxAgeMs must be between 1ms and 30 days.',
      );
    }
    this.managerId =
      options.managerId ??
      `manager-${process.pid}-${randomUUID()}`;
    validateManagerId(this.managerId);
  }

  acquire(
    options: AcquireDatabaseTemplateOptions,
  ): Promise<ManagedDatabaseTemplate> {
    return this.exclusive(() => this.acquireUnsafe(options));
  }

  pruneExpired(): Promise<readonly string[]> {
    return this.exclusive(async () => {
      const now = managerNow(this.options.now).getTime();
      const expired = [...this.entries.values()].filter(
        entry =>
          entry.leases === 0 &&
          Date.parse(entry.manifest.expiresAt) <= now,
      );
      for (const entry of expired) {
        await this.disposeEntry(entry);
      }
      return expired.map(entry => entry.manifest.id);
    });
  }

  invalidate(key?: string): Promise<readonly string[]> {
    return this.exclusive(async () => {
      const selected = [...this.entries.values()].filter(
        entry => key === undefined || entry.manifest.key === key,
      );
      const leased = selected.find(entry => entry.leases > 0);
      if (leased) {
        throw new RuleReplayConfigurationError(
          `Cannot invalidate database template "${leased.manifest.key}" while ${leased.leases} lease(s) are active.`,
        );
      }
      for (const entry of selected) {
        await this.disposeEntry(entry);
      }
      return selected.map(
        entry => entry.manifest.databaseName,
      );
    });
  }

  dispose(): Promise<void> {
    return this.exclusive(async () => {
      const leased = [...this.entries.values()].find(
        entry => entry.leases > 0,
      );
      if (leased) {
        throw new RuleReplayConfigurationError(
          `Cannot dispose database template manager while "${leased.manifest.key}" has ${leased.leases} active lease(s).`,
        );
      }
      for (const entry of [...this.entries.values()]) {
        await this.disposeEntry(entry);
      }
      this.closed = true;
    }, true);
  }

  manifests(): readonly DatabaseTemplateManifest[] {
    return [...this.entries.values()]
      .map(entry => entry.manifest)
      .sort((left, right) =>
        left.key.localeCompare(right.key),
      );
  }

  private async acquireUnsafe(
    options: AcquireDatabaseTemplateOptions,
  ): Promise<ManagedDatabaseTemplate> {
    if (this.closed) {
      throw new RuleReplayConfigurationError(
        'Cannot acquire a template from a disposed database template manager.',
      );
    }
    if (!TEMPLATE_KEY.test(options.key)) {
      throw new RuleReplayConfigurationError(
        'Database template key must use lowercase product language.',
      );
    }
    if (options.key.length > MAX_TEMPLATE_KEY_LENGTH) {
      throw new RuleReplayConfigurationError(
        `Database template key must be at most ${MAX_TEMPLATE_KEY_LENGTH} characters.`,
      );
    }
    validateSourceFingerprint(options.sourceFingerprint);
    if (
      !options.migrationHash.trim() ||
      options.migrationHash.trim() !==
        options.migrationHash ||
      options.migrationHash.length >
        MAX_IDENTITY_LENGTH
    ) {
      throw new RuleReplayConfigurationError(
        'Database template migrationHash must be visible.',
      );
    }
    if (
      options.schemaHash !== undefined &&
      (!options.schemaHash.trim() ||
        options.schemaHash.trim() !==
          options.schemaHash ||
        options.schemaHash.length >
          MAX_IDENTITY_LENGTH)
    ) {
      throw new RuleReplayConfigurationError(
        'Database template schemaHash must be visible when provided.',
      );
    }
    const now = managerNow(this.options.now);
    const configurationHash = contentHash(
      options.configuration ?? {},
    );
    const fingerprint = templateFingerprint({
      key: options.key,
      sourceFingerprint: options.sourceFingerprint,
      migrationHash: options.migrationHash,
      schemaHash: options.schemaHash,
      configurationHash,
    });
    const existing = this.entries.get(options.key);
    if (existing) {
      const expired =
        Date.parse(existing.manifest.expiresAt) <=
        now.getTime();
      if (
        existing.state === 'ready' &&
        existing.manifest.fingerprint === fingerprint &&
        !expired
      ) {
        return this.lease(existing, true);
      }
      if (existing.leases > 0) {
        throw new RuleReplayConfigurationError(
          `Cannot invalidate database template "${options.key}" while ${existing.leases} lease(s) are active.`,
        );
      }
      await this.disposeEntry(existing);
    }

    while (this.entries.size >= this.maxTemplates) {
      const candidate = [...this.entries.values()]
        .filter(entry => entry.leases === 0)
        .sort(
          (left, right) =>
            left.lastUsedAt - right.lastUsedAt,
        )[0];
      if (!candidate) {
        throw new RuleReplayConfigurationError(
          `Database template manager reached its ${this.maxTemplates}-template bound and every template is leased.`,
        );
      }
      await this.disposeEntry(candidate);
    }

    const {
      key: _key,
      sourceFingerprint: _sourceFingerprint,
      migrationHash,
      schemaHash,
      configuration: _configuration,
      migrate,
      ...databaseOptions
    } = options;
    const template = await createDatabaseTemplate({
      ...databaseOptions,
      migrate,
    });
    const createdAt = now.toISOString();
    const manifest: DatabaseTemplateManifest = Object.freeze({
      version:
        DATABASE_TEMPLATE_MANIFEST_VERSION,
      id: `TEMPLATE-${fingerprint
        .slice(0, 16)
        .toUpperCase()}`,
      key: options.key,
      fingerprint,
      sourceFingerprint: options.sourceFingerprint,
      databaseName: template.name,
      migrationHash,
      ...(schemaHash ? { schemaHash } : {}),
      configurationHash,
      createdAt,
      expiresAt: new Date(
        now.getTime() + this.maxAgeMs,
      ).toISOString(),
      owner: Object.freeze({
        managerId: this.managerId,
        processId: process.pid,
      }),
    });
    const path = manifestPath(
      this.directory,
      options.key,
      fingerprint,
      template.name,
    );
    try {
      await writeManifest(path, manifest);
      await this.options.cache?.templateState.set(
        {
          sourceFingerprint: options.sourceFingerprint,
          templateFingerprint: fingerprint,
        },
        {
          templateName: template.name,
          migrationHash,
          ...(schemaHash ? { schemaHash } : {}),
          manifest: manifestRecord(manifest),
        },
      );
    } catch (error) {
      const cleanup = await Promise.allSettled([
        template.dispose(),
        deleteFileIfPresent(path),
        this.options.cache?.templateState.delete({
          sourceFingerprint:
            options.sourceFingerprint,
          templateFingerprint: fingerprint,
        }) ?? Promise.resolve(),
      ]);
      const cleanupErrors = cleanup
        .filter(
          (
            result,
          ): result is PromiseRejectedResult =>
            result.status === 'rejected',
        )
        .map(result => result.reason);
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          'Creating a managed database template failed and cleanup was incomplete.',
        );
      }
      throw error;
    }
    const entry: ManagedEntry = {
      template,
      manifest,
      manifestPath: path,
      leases: 0,
      lastUsedAt: now.getTime(),
      state: 'ready',
    };
    this.entries.set(options.key, entry);
    return this.lease(entry, false);
  }

  private lease(
    entry: ManagedEntry,
    reused: boolean,
  ): ManagedDatabaseTemplate {
    if (entry.state !== 'ready') {
      throw new RuleReplayConfigurationError(
        `Database template "${entry.manifest.key}" is being disposed and cannot be leased.`,
      );
    }
    entry.leases += 1;
    entry.lastUsedAt = managerNow(
      this.options.now,
    ).getTime();
    let released = false;
    let releasePromise: Promise<void> | undefined;
    const lease: ManagedDatabaseTemplate = {
      manifest: entry.manifest,
      manifestPath: entry.manifestPath,
      reused,
      clone: options =>
        this.exclusive(async () => {
          if (released) {
            throw new RuleReplayConfigurationError(
              `Database template lease "${entry.manifest.key}" has been released.`,
            );
          }
          entry.lastUsedAt = managerNow(
            this.options.now,
          ).getTime();
          return entry.template.clone(options);
        }),
      release: () => {
        releasePromise ??= this.exclusive(async () => {
          if (released) return;
          released = true;
          entry.leases = Math.max(0, entry.leases - 1);
          entry.lastUsedAt = managerNow(
            this.options.now,
          ).getTime();
        });
        return releasePromise;
      },
    };
    return Object.freeze(lease);
  }

  private async disposeEntry(
    entry: ManagedEntry,
  ): Promise<void> {
    if (entry.leases > 0) {
      throw new RuleReplayConfigurationError(
        `Cannot dispose database template "${entry.manifest.key}" while ${entry.leases} lease(s) are active.`,
      );
    }
    entry.state = 'disposing';
    const cleanup = await Promise.allSettled([
      entry.template.dispose(),
      deleteFileIfPresent(entry.manifestPath),
      this.options.cache?.templateState.delete({
        sourceFingerprint:
          entry.manifest.sourceFingerprint,
        templateFingerprint:
          entry.manifest.fingerprint,
      }) ?? Promise.resolve(),
    ]);
    const failures = cleanup.filter(
      (
        result,
      ): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );
    if (failures.length > 0) {
      throw new AggregateError(
        failures.map(result => result.reason),
        `Disposing database template "${entry.manifest.key}" was incomplete.`,
      );
    }
    this.entries.delete(entry.manifest.key);
  }

  private exclusive<T>(
    operation: () => Promise<T>,
    allowClosed = false,
  ): Promise<T> {
    const run = this.operation.then(async () => {
      if (this.closed && !allowClosed) {
        throw new RuleReplayConfigurationError(
          'Database template manager has been disposed.',
        );
      }
      return operation();
    });
    this.operation = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
