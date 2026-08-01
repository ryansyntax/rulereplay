# PostgreSQL inspection and managed templates

RuleReplay treats retained databases and reusable templates as owned resources,
not anonymous databases that may be left behind.

## Inspecting a failed database

Enable bounded retention on a PostgreSQL tier:

```ts
const databaseTier = postgres({
  createDatabase,
  migrate: applyMigrations,
  migrationProof: {
    directory: 'prisma/migrations',
  },
  seed: seedWorld,
  failureInspection: {
    directory: '.rulereplay/postgres-inspections',
    retainForMs: 60 * 60 * 1_000,
  },
});
```

When a law fails, RuleReplay writes an owner-private manifest before deciding not
to dispose the database. If that write or its validation fails, the database is
disposed instead. A manifest contains only:

- the safe database name;
- law, tier, seed, and run identity;
- retention and expiry timestamps;
- an opaque owner token and process ID.

Connection strings, passwords, and failure bodies are never written. The
directory is mode `0700` and each manifest is mode `0600` on platforms that
support POSIX permissions. Retention is limited to 30 days.

Inspect a retained database without mutating it:

```ts
const inspection = await inspectRetainedDatabase({
  manifest:
    '.rulereplay/postgres-inspections/rulereplay_failed_case.json',
  connectionString: process.env.DATABASE_ADMIN_URL!,
});
```

The result reports whether the database still exists, whether it is a template,
whether it accepts connections, its size, active connections, and whether its
retention deadline has elapsed. Manifest structure, ownership fields, ID
integrity, timestamps, database names, and PostgreSQL metadata all fail closed
when malformed.

Expiry is a cleanup deadline, not an asynchronous deletion promise. Run
`rulereplay clean` with the same disposable prefix and a conservative age after
inspection. Cleanup never derives authority from a manifest and never targets
an arbitrary database name.

## Reusing migrated templates

`DatabaseTemplateManager` creates a migrated template once and leases it to
callers:

```ts
const templates = new DatabaseTemplateManager({
  directory: '.rulereplay/postgres-templates',
  maxTemplates: 4,
  maxAgeMs: 24 * 60 * 60 * 1_000,
});

const template = await templates.acquire({
  key: 'supplier-assurance',
  sourceFingerprint: 'postgres-ci',
  migrationHash,
  schemaHash,
  configuration: {
    extensions: ['citext'],
  },
  connectionString: process.env.DATABASE_ADMIN_URL!,
  migrate: applyMigrations,
});

try {
  const database = await template.clone();
  try {
    // Seed and execute one authoritative law case.
  } finally {
    await database.dispose();
  }
} finally {
  await template.release();
}

await templates.dispose();
```

The `sourceFingerprint` is a caller-supplied, credential-free server identity.
The manager hashes configuration rather than persisting it.

### Reuse and invalidation contract

A template fingerprint covers:

- manifest format version;
- product key;
- credential-free source identity;
- migration hash;
- optional schema hash;
- configuration hash.

An unexpired matching acquisition reuses the template. Any changed proof input
causes the old template to be removed and rebuilt. Invalidation, expiry, and
manager disposal refuse to proceed while a lease is active. Clone, release,
acquire, eviction, and disposal are serialized so a template cannot disappear
during a clone operation.

`maxTemplates` is a hard per-manager ownership bound. At capacity, only the
least-recently-used unleased entry may be evicted; acquisition fails if every
entry is leased. `maxAgeMs` is also bounded to 30 days, and `pruneExpired()`
removes expired unleased entries. `invalidate()` provides explicit removal.

Each live entry has a private, versioned, integrity-checked manifest with a
unique database name and manager owner. A configured `DeterministicCache`
receives the same template state and is deleted coherently during teardown.
Failed teardown remains retryable and never makes a partially disposed entry
reusable.

The manager deliberately reuses only templates it owns in the current process;
a manifest is evidence, not permission to resurrect an unknown database after
a crash. Use prefix-scoped `rulereplay clean` to recover abandoned template
databases after the safety age. This keeps cross-process ownership explicit and
avoids trusting stale files as database authority.
