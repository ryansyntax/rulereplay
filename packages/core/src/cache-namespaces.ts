import { contentHash } from './hash.js';
import type {
  CacheStore,
} from './cache.js';
import type {
  TierName,
  UnknownRecord,
} from './types.js';

export const CACHE_NAMESPACE_VERSIONS = Object.freeze({
  generatedWorlds: 2,
  stableObservations: 2,
  schemaMetadata: 2,
  migrationState: 2,
  templateState: 2,
  knownSuccesses: 2,
} as const);

export interface DeterministicCacheScope {
  readonly packageVersion: string;
  readonly configuration: unknown;
  readonly schemaHash?: string;
  readonly migrationHash?: string;
}

export interface GeneratedWorldCacheKey {
  readonly lawId: string;
  readonly lawFingerprint: string;
  readonly generatorFingerprint: string;
  readonly seed: number;
  readonly run: number;
  readonly path?: string;
}

export interface GeneratedWorldCacheValue {
  readonly world: unknown;
}

export interface StableObservationCacheKey {
  readonly lawId: string;
  readonly lawFingerprint: string;
  readonly tier: TierName;
  readonly authorityFingerprint: string;
  readonly observerFingerprint: string;
  readonly worldFingerprint: string;
}

export interface StableObservationCacheValue {
  readonly observation: unknown;
}

export interface SchemaMetadataCacheKey {
  /**
   * A credential-free identity for the database server or schema source.
   */
  readonly sourceFingerprint: string;
}

export interface SchemaMetadataCacheValue {
  readonly schemaHash: string;
  readonly metadata: UnknownRecord;
}

export interface MigrationStateCacheKey {
  readonly sourceFingerprint: string;
  readonly repositoryManifestHash: string;
}

export interface MigrationStateCacheValue {
  readonly current: boolean;
  readonly appliedIds: readonly string[];
  readonly databaseManifestHash: string;
}

export interface TemplateStateCacheKey {
  readonly sourceFingerprint: string;
  readonly templateFingerprint: string;
}

export interface TemplateStateCacheValue {
  readonly templateName: string;
  readonly migrationHash: string;
  readonly schemaHash?: string;
  readonly manifest: UnknownRecord;
}

export interface KnownSuccessCacheKey {
  readonly lawFingerprint: string;
  readonly tierFingerprint: string;
  readonly tier: TierName;
  readonly runs: number;
  readonly seed: number;
  readonly path?: string;
}

export interface KnownSuccessCacheValue {
  readonly passed: true;
}

interface NamespaceEntry<TValue> {
  readonly formatVersion: 1;
  readonly namespace: string;
  readonly namespaceVersion: number;
  readonly scopeFingerprint: string;
  readonly keyFingerprint: string;
  readonly value: TValue;
}

export type CacheResolutionSource =
  | 'cache'
  | 'loader'
  | 'in-flight';

export interface CacheResolution<TValue> {
  readonly value: TValue;
  readonly source: CacheResolutionSource;
}

export class VersionedCacheNamespace<TKey, TValue> {
  private readonly inFlight = new Map<
    string,
    Promise<TValue>
  >();

  constructor(
    private readonly store: CacheStore,
    readonly name: string,
    readonly version: number,
    readonly scopeFingerprint: string,
  ) {
    if (!name.trim()) {
      throw new TypeError(
        'A cache namespace requires a visible name.',
      );
    }
    if (!Number.isInteger(version) || version < 1) {
      throw new TypeError(
        'A cache namespace version must be a positive integer.',
      );
    }
    if (!/^[a-f0-9]{64}$/.test(scopeFingerprint)) {
      throw new TypeError(
        'A cache namespace scope must be a SHA-256 fingerprint.',
      );
    }
  }

  fingerprint(key: TKey): string {
    const keyFingerprint = contentHash(key);
    return contentHash({
      formatVersion: 1,
      namespace: this.name,
      namespaceVersion: this.version,
      scopeFingerprint: this.scopeFingerprint,
      keyFingerprint,
    });
  }

  async get(key: TKey): Promise<TValue | undefined> {
    const keyFingerprint = contentHash(key);
    const entry = await this.store.get<
      NamespaceEntry<TValue>
    >(this.fingerprint(key));
    if (
      entry?.formatVersion !== 1 ||
      entry.namespace !== this.name ||
      entry.namespaceVersion !== this.version ||
      entry.scopeFingerprint !== this.scopeFingerprint ||
      entry.keyFingerprint !== keyFingerprint ||
      !Object.hasOwn(entry, 'value')
    ) {
      return undefined;
    }
    return entry.value;
  }

  async set(key: TKey, value: TValue): Promise<void> {
    const keyFingerprint = contentHash(key);
    await this.store.set<NamespaceEntry<TValue>>(
      this.fingerprint(key),
      {
        formatVersion: 1,
        namespace: this.name,
        namespaceVersion: this.version,
        scopeFingerprint: this.scopeFingerprint,
        keyFingerprint,
        value,
      },
    );
  }

  async delete(key: TKey): Promise<void> {
    await this.store.delete(this.fingerprint(key));
  }

  async getOrLoad(
    key: TKey,
    load: () => Promise<TValue>,
  ): Promise<CacheResolution<TValue>> {
    const cached = await this.get(key);
    if (cached !== undefined) {
      return {
        value: cached,
        source: 'cache',
      };
    }

    const fingerprint = this.fingerprint(key);
    const running = this.inFlight.get(fingerprint);
    if (running) {
      return {
        value: await running,
        source: 'in-flight',
      };
    }

    const pending = (async () => {
      const value = await load();
      await this.set(key, value);
      return value;
    })();
    this.inFlight.set(fingerprint, pending);
    try {
      return {
        value: await pending,
        source: 'loader',
      };
    } finally {
      this.inFlight.delete(fingerprint);
    }
  }
}

const requireScope = (
  scope: DeterministicCacheScope,
): string => {
  if (!scope.packageVersion.trim()) {
    throw new TypeError(
      'A deterministic cache scope requires a package version.',
    );
  }
  for (const [name, value] of [
    ['schemaHash', scope.schemaHash],
    ['migrationHash', scope.migrationHash],
  ] as const) {
    if (value !== undefined && !value.trim()) {
      throw new TypeError(
        `A deterministic cache scope ${name} must not be empty.`,
      );
    }
  }
  return contentHash({
    scopeVersion: 1,
    packageVersion: scope.packageVersion,
    configuration: scope.configuration,
    schemaHash: scope.schemaHash,
    migrationHash: scope.migrationHash,
  });
};

export class DeterministicCache {
  readonly scopeFingerprint: string;
  readonly generatedWorlds: VersionedCacheNamespace<
    GeneratedWorldCacheKey,
    GeneratedWorldCacheValue
  >;
  readonly stableObservations: VersionedCacheNamespace<
    StableObservationCacheKey,
    StableObservationCacheValue
  >;
  readonly schemaMetadata: VersionedCacheNamespace<
    SchemaMetadataCacheKey,
    SchemaMetadataCacheValue
  >;
  readonly migrationState: VersionedCacheNamespace<
    MigrationStateCacheKey,
    MigrationStateCacheValue
  >;
  readonly templateState: VersionedCacheNamespace<
    TemplateStateCacheKey,
    TemplateStateCacheValue
  >;
  readonly knownSuccesses: VersionedCacheNamespace<
    KnownSuccessCacheKey,
    KnownSuccessCacheValue
  >;

  constructor(
    store: CacheStore,
    scope: DeterministicCacheScope,
  ) {
    this.scopeFingerprint = requireScope(scope);
    this.generatedWorlds = new VersionedCacheNamespace(
      store,
      'generated-worlds',
      CACHE_NAMESPACE_VERSIONS.generatedWorlds,
      this.scopeFingerprint,
    );
    this.stableObservations = new VersionedCacheNamespace(
      store,
      'stable-observations',
      CACHE_NAMESPACE_VERSIONS.stableObservations,
      this.scopeFingerprint,
    );
    this.schemaMetadata = new VersionedCacheNamespace(
      store,
      'schema-metadata',
      CACHE_NAMESPACE_VERSIONS.schemaMetadata,
      this.scopeFingerprint,
    );
    this.migrationState = new VersionedCacheNamespace(
      store,
      'migration-state',
      CACHE_NAMESPACE_VERSIONS.migrationState,
      this.scopeFingerprint,
    );
    this.templateState = new VersionedCacheNamespace(
      store,
      'template-state',
      CACHE_NAMESPACE_VERSIONS.templateState,
      this.scopeFingerprint,
    );
    this.knownSuccesses = new VersionedCacheNamespace(
      store,
      'known-successes',
      CACHE_NAMESPACE_VERSIONS.knownSuccesses,
      this.scopeFingerprint,
    );
  }
}

export const createDeterministicCache = (
  store: CacheStore,
  scope: DeterministicCacheScope,
): DeterministicCache =>
  new DeterministicCache(store, scope);
