# Automatic PostgreSQL migration proof

An authoritative PostgreSQL run must not rely on an application callback to
remember schema verification. Configure the repository migration directory on
the tier:

```ts
const databaseTier = postgres({
  createDatabase: () => template.clone(),
  migrate: applyMigrations,
  migrationProof: {
    directory: 'prisma/migrations',
  },
  seed: seedWorld,
});
```

The tier lifecycle is fixed:

```text
create database
→ migrate
→ derive repository manifest
→ read applied database records
→ assert ids and checksums
→ optional custom verification
→ seed
→ execute law
→ dispose
```

If proof fails, seed and law code never run.

## Default Prisma proof

Defaults target `_prisma_migrations`:

- ID: `migration_name`;
- checksum: `checksum`;
- completed: `finished_at IS NOT NULL`;
- rolled back: `rolled_back_at IS NULL`.

Repository checksums are standard SHA-256 hashes of the exact migration file
bytes, matching persisted source checksums rather than hashing a JSON-encoded
string. The overall manifest hash includes every migration ID and content hash.

Proof rejects:

- migrations present in the repository but missing from the database;
- unexpected applied database migrations;
- duplicate successfully applied migration IDs;
- changed migration file content;
- missing database checksums;
- rolled-back or unfinished records being treated as applied.

The migration table and column identifiers are validated before interpolation.

## Other migration systems

Override table and columns explicitly:

```ts
migrationProof: {
  directory: 'db/migrations',
  fileName: 'up.sql',
  table: 'schema_migrations',
  idColumn: 'version',
  completedColumn: false,
  rolledBackColumn: false,
  checksumColumn: false,
  requireChecksums: false,
}
```

Disabling checksums is an explicit reduction to ID-set proof. RuleReplay rejects
the contradictory configuration `requireChecksums: true` with
`checksumColumn: false`.

By default, a disposable database's `connectionString` is used. A custom
database wrapper can provide a credential at execution time:

```ts
migrationProof: {
  directory: 'db/migrations',
  connectionString: database => database.testUrl,
}
```

Connection strings never enter proof metadata. Receipts retain only counts,
repository and database hashes, checksum policy, and the authoritative
repository migration hash.

`verifyAuthoritativeMigrations` is available for lower-level client workflows;
`proveDatabaseMigrations` adds repository discovery and connection lifecycle.
