# Deterministic cache architecture

RuleReplay cache entries are separated by meaning. A generated world cannot be
mistaken for an observation, and schema metadata cannot be reused as migration
or template state.

## Namespaces

| Namespace | Keyed by | Value |
| --- | --- | --- |
| `generated-worlds` | law, generator, seed, run, replay path | Generated product world |
| `stable-observations` | law, tier, authority, observer, world | Canonical observation |
| `schema-metadata` | credential-free schema-source identity | Schema hash and metadata |
| `migration-state` | schema source and repository manifest | Applied IDs and database manifest |
| `template-state` | schema source and template configuration | Template name and manifest |
| `known-successes` | law, tier adapter, runs, seed, path | Successful pure proof |

Every namespace has its own integer schema version in
`CACHE_NAMESPACE_VERSIONS`. Bump only the affected namespace when its key or
value semantics change.

## Scope invalidation

Create one typed facade over any `CacheStore`:

```ts
const cache = createDeterministicCache(store, {
  packageVersion: '0.1.0',
  configuration: ruleReplayConfig,
  schemaHash,
  migrationHash,
});
```

The scope fingerprint includes:

- RuleReplay package version;
- canonicalised semantic configuration;
- schema hash;
- migration hash.

Each storage key also includes the namespace name, namespace version, and a
canonical key fingerprint. Object key order does not affect fingerprints.
Canonical encoding is typed, so values such as a `Date` and its ISO string
cannot share a cache key.
Changing any scope input produces a miss rather than reading stale state.

The core runner uses `known-successes`; PostgreSQL and orchestration layers can
share the other namespaces without sharing value types or invalidation rules.
Fast-check arbitraries receive a deterministic structural source fingerprint,
while disabled caches do not force law inputs through cache-key
serialization.

## Known-success safety

A function's source text does not contain its closed-over values. Reusing a
successful proof from source text alone could therefore hide a changed
dependency, feature flag, or factory argument.

Known-success caching is opt-in per law through `behaviorFingerprint`:

```ts
invariant({
  id: 'redirect.slug-resolves-once',
  behaviorFingerprint: {
    redirectRules: 'v3',
    normalizer: normalizerVersion,
  },
  given: redirectWorlds,
  run: resolveRedirect,
  must: redirectIsValid,
});
```

Include every behavior-affecting value that function source cannot reveal and
change the fingerprint when that behavior changes. The built-in `pure()` tier
has a stable adapter fingerprint. A custom tier named `pure` must also declare
`behaviorFingerprint`; otherwise known-success caching remains disabled.
Omitting either identity safely executes the law and reports cache metrics as
disabled.

## Entry validation

Values are wrapped in a namespace envelope before reaching the low-level
store. Reads validate the format version, namespace, namespace version, scope,
and logical key fingerprint. Corrupt, poisoned, obsolete, or cross-namespace
entries are misses.

`FileCache` v2 writes typed canonical values into owner-private files through a
temporary file and atomic rename. Callers must use credential-free source
fingerprints in keys; database URLs, tokens, and provider credentials do not
belong in cache material.

Known-success storage is an optimization, not an authority. A cache backend
read failure degrades to normal execution, and a write failure cannot replace
a successful law result. Failed file publications remove their exact
temporary file. Concurrent same-key writers may race to publish, but the final
entry is always one complete canonical value with no shared temporary path.

## Concurrent loads

`getOrLoad` deduplicates concurrent work for the same fully scoped key:

```ts
const result = await cache.schemaMetadata.getOrLoad(
  { sourceFingerprint },
  inspectSchema,
);
```

`result.source` is `cache`, `loader`, or `in-flight`, which feeds run metrics
without guessing. Loader failures are never cached, and the in-flight entry is
always cleared.
