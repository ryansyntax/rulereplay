# @rulereplay/postgres

Disposable PostgreSQL tiers, migration verification, transaction probes, and
concurrency helpers for RuleReplay.

## Install

```bash
npm install --save-dev @rulereplay/core @rulereplay/postgres
```

## Capabilities

- Create, clone, discover, and safely remove disposable databases.
- Build and lease migrated database templates with private manifests,
  proof-input invalidation, expiry, and bounded ownership.
- Automatically derive repository manifests and refuse execution when applied
  migration IDs or source checksums disagree.
- Retain failed databases only behind bounded credential-free inspection
  manifests and inspect them without mutation.
- Bind PostgreSQL or Prisma authorities to the active generated world.
- Exercise transaction isolation and PostgreSQL advisory locks.

Use a maintenance database URL with permission to create and drop databases.
Disposable names are validated and teardown is scoped to RuleReplay-owned
databases. Cleanup considers databases abandoned after one hour by default;
pass `olderThanMs: 0` only when intentionally removing every matching
disposable database. Abandoned template databases are made droppable before
removal.

Configure `migrationProof: { directory: 'prisma/migrations' }` on `postgres()`
for fail-closed Prisma ID, checksum, completion, and rollback verification
before seeding. Other migration tables can override every identifier or
explicitly choose ID-only proof.

Use `DatabaseTemplateManager` when templates should be reused across law cases
in one process. It serializes acquisitions and clones, blocks disposal while a
lease is active, rebuilds on migration/schema/configuration changes, and evicts
only unleased templates within its configured bound. Configure
`failureInspection` on `postgres()` for safe post-failure retention. See the
repository guide for the complete ownership and cleanup contract.

Requires Node.js 20.11 or newer and PostgreSQL. Licensed under MIT.
