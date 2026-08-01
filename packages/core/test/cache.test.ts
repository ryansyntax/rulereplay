import {
  DeterministicCache,
  FileCache,
  MemoryCache,
  VersionedCacheNamespace,
  createDeterministicCache,
} from '@rulereplay/core';
import type {
  DeterministicCacheScope,
  GeneratedWorldCacheKey,
} from '@rulereplay/core';
import {
  mkdir,
  mkdtemp,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const scope: DeterministicCacheScope = {
  packageVersion: '0.1.0',
  configuration: {
    failClosed: true,
    runs: { pure: 1_000 },
  },
  schemaHash: 'schema-a',
  migrationHash: 'migration-a',
};

const worldKey: GeneratedWorldCacheKey = {
  lawId: 'compliance.missing-work-is-never-green',
  lawFingerprint: 'law-a',
  generatorFingerprint: 'generator-a',
  seed: 20260726,
  run: 17,
};

describe('typed deterministic cache namespaces', () => {
  it('keeps world, observation, schema, migration, and template entries isolated and typed', async () => {
    const cache = createDeterministicCache(
      new MemoryCache(),
      scope,
    );
    await cache.generatedWorlds.set(worldKey, {
      world: {
        supplierId: 'supplier-1',
        missing: ['custom-01'],
      },
    });
    await cache.stableObservations.set(
      {
        lawId: worldKey.lawId,
        lawFingerprint: 'law-a',
        tier: 'pure',
        authorityFingerprint: 'authority-a',
        observerFingerprint: 'observer-a',
        worldFingerprint: 'world-a',
      },
      {
        observation: {
          status: 'RED',
          missing: ['custom-01'],
        },
      },
    );
    await cache.schemaMetadata.set(
      { sourceFingerprint: 'database-a' },
      {
        schemaHash: 'schema-a',
        metadata: {
          tables: ['supplier', 'requirement'],
        },
      },
    );
    await cache.migrationState.set(
      {
        sourceFingerprint: 'database-a',
        repositoryManifestHash: 'migration-a',
      },
      {
        current: true,
        appliedIds: ['001_init', '002_requirements'],
        databaseManifestHash: 'migration-a',
      },
    );
    await cache.templateState.set(
      {
        sourceFingerprint: 'database-a',
        templateFingerprint: 'template-a',
      },
      {
        templateName: 'rulereplay_template_a',
        migrationHash: 'migration-a',
        schemaHash: 'schema-a',
        manifest: {
          owner: 'rulereplay',
          bounded: true,
        },
      },
    );

    await expect(
      cache.generatedWorlds.get(worldKey),
    ).resolves.toEqual({
      world: {
        supplierId: 'supplier-1',
        missing: ['custom-01'],
      },
    });
    await expect(
      cache.schemaMetadata.get({
        sourceFingerprint: 'database-a',
      }),
    ).resolves.toEqual({
      schemaHash: 'schema-a',
      metadata: {
        tables: ['supplier', 'requirement'],
      },
    });
    expect(
      cache.generatedWorlds.fingerprint(worldKey),
    ).not.toBe(
      cache.stableObservations.fingerprint({
        lawId: worldKey.lawId,
        lawFingerprint: 'law-a',
        tier: 'pure',
        authorityFingerprint: 'authority-a',
        observerFingerprint: 'observer-a',
        worldFingerprint: 'world-a',
      }),
    );
  });

  it.each([
    {
      name: 'package version',
      change: {
        packageVersion: '0.2.0',
      },
    },
    {
      name: 'configuration',
      change: {
        configuration: {
          failClosed: true,
          runs: { pure: 500 },
        },
      },
    },
    {
      name: 'schema hash',
      change: {
        schemaHash: 'schema-b',
      },
    },
    {
      name: 'migration hash',
      change: {
        migrationHash: 'migration-b',
      },
    },
  ])('invalidates on a changed $name', async ({ change }) => {
    const store = new MemoryCache();
    const original = new DeterministicCache(store, scope);
    await original.generatedWorlds.set(worldKey, {
      world: { status: 'RED' },
    });

    const changed = new DeterministicCache(store, {
      ...scope,
      ...change,
    });
    await expect(
      changed.generatedWorlds.get(worldKey),
    ).resolves.toBeUndefined();
  });

  it('canonicalises key objects and fails closed on poisoned envelopes or namespace versions', async () => {
    const store = new MemoryCache();
    const cache = new DeterministicCache(store, scope);
    const reorderedKey: GeneratedWorldCacheKey = {
      run: 17,
      seed: 20260726,
      generatorFingerprint: 'generator-a',
      lawFingerprint: 'law-a',
      lawId: 'compliance.missing-work-is-never-green',
    };
    expect(
      cache.generatedWorlds.fingerprint(reorderedKey),
    ).toBe(cache.generatedWorlds.fingerprint(worldKey));

    await store.set(
      cache.generatedWorlds.fingerprint(worldKey),
      {
        formatVersion: 1,
        namespace: 'stable-observations',
        namespaceVersion: 1,
        scopeFingerprint: cache.scopeFingerprint,
        keyFingerprint: 'poisoned',
        value: { world: 'unsafe' },
      },
    );
    await expect(
      cache.generatedWorlds.get(worldKey),
    ).resolves.toBeUndefined();

    const futureNamespace = new VersionedCacheNamespace<
      GeneratedWorldCacheKey,
      { world: unknown }
    >(
      store,
      'generated-worlds',
      cache.generatedWorlds.version + 1,
      cache.scopeFingerprint,
    );
    await futureNamespace.set(worldKey, {
      world: 'future-format',
    });
    await expect(
      cache.generatedWorlds.get(worldKey),
    ).resolves.toBeUndefined();
  });

  it('deduplicates concurrent loaders without caching failures', async () => {
    const cache = new DeterministicCache(
      new MemoryCache(),
      scope,
    );
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const load = vi.fn(async () => {
      await gate;
      return {
        schemaHash: 'schema-a',
        metadata: { tables: 2 },
      };
    });
    const key = { sourceFingerprint: 'database-a' };
    const first = cache.schemaMetadata.getOrLoad(key, load);
    const second = cache.schemaMetadata.getOrLoad(key, load);
    await Promise.resolve();
    release();

    const resolved = await Promise.all([first, second]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(
      resolved.map(result => result.source).sort(),
    ).toEqual(['in-flight', 'loader']);

    const failedLoad = vi.fn(async () => {
      throw new Error('metadata unavailable');
    });
    const failedKey = {
      sourceFingerprint: 'database-failing',
    };
    await expect(
      cache.schemaMetadata.getOrLoad(
        failedKey,
        failedLoad,
      ),
    ).rejects.toThrow('metadata unavailable');
    await expect(
      cache.schemaMetadata.get(failedKey),
    ).resolves.toBeUndefined();
  });

  it('persists namespace envelopes through the file cache', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-namespaced-cache-'),
    );
    const first = new DeterministicCache(
      new FileCache(directory),
      scope,
    );
    const shared = {
      status: 'RED',
    };
    const world = {
      timestamp: new Date('2026-07-26T00:00:00.000Z'),
      aliases: new Map([['primary', 'short.example']]),
      optional: undefined,
      sharedLeft: shared,
      sharedRight: shared,
    };
    await first.generatedWorlds.set(worldKey, { world });

    const second = new DeterministicCache(
      new FileCache(directory),
      scope,
    );
    const persisted = await second.generatedWorlds.get(worldKey);
    expect(persisted?.world).toEqual(world);
    const revived = persisted?.world as typeof world;
    expect(revived.timestamp).toBeInstanceOf(Date);
    expect(revived.aliases).toBeInstanceOf(Map);
    expect(Object.hasOwn(revived, 'optional')).toBe(true);
    expect(revived.sharedLeft).toBe(revived.sharedRight);
  });

  it('removes temporary files after a failed cache publication', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-failed-file-cache-'),
    );
    const key = 'cd'.repeat(32);
    const shard = join(directory, key.slice(0, 2));
    const finalPath = join(shard, `${key}.json`);
    await mkdir(finalPath, { recursive: true });

    await expect(
      new FileCache(directory).set(key, {
        value: 'synthetic',
      }),
    ).rejects.toThrow();
    expect(
      (await readdir(shard)).filter(name =>
        name.endsWith('.tmp'),
      ),
    ).toEqual([]);
  });

  it('publishes one valid value under concurrent same-key writes', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-concurrent-file-cache-'),
    );
    const key = 'ef'.repeat(32);
    const cache = new FileCache(directory);
    await Promise.all(
      Array.from({ length: 24 }, (_, writer) =>
        cache.set(key, {
          writer,
          timestamp: new Date(1_700_000_000_000 + writer),
        }),
      ),
    );

    const value = await cache.get<{
      writer: number;
      timestamp: Date;
    }>(key);
    expect(value?.writer).toBeGreaterThanOrEqual(0);
    expect(value?.writer).toBeLessThan(24);
    expect(value?.timestamp).toBeInstanceOf(Date);
    const entries = await readdir(
      join(directory, key.slice(0, 2)),
    );
    expect(entries.filter(name => name.endsWith('.json'))).toEqual([
      `${key}.json`,
    ]);
    expect(
      entries.filter(name => name.endsWith('.tmp')),
    ).toEqual([]);
  });
});
