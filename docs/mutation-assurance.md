# Mutation assurance for repairs

A green replay proves that the repaired code handles one receipt. Mutation
assurance additionally proves that the affected law detects a deliberately
reintroduced version of the defect.

`verifyRepair()` requires mutation assurance whenever a `finding` is supplied:

```ts
const verification = await verifyRepair({
  repository: process.cwd(),
  finding: 'RULEREPLAY-0001',
  mutations: [
    {
      id: 'reject-missing-evidence',
      lawId:
        'compliance.missing-work-is-never-green',
      file: 'src/compliance/status.ts',
      find: `missing.length === 0`,
      replace: `missing.length >= 0`,
      command: {
        command: 'npx',
        args: [
          '--no-install',
          'rulereplay',
          'run',
          'compliance.missing-work-is-never-green',
          '--seed',
          '20260726',
        ],
        label: 'Focused compliance law',
      },
      failureOutputIncludes: [
        'Missing evidence produced GREEN',
      ],
    },
  ],
});
```

The mutation should remain valid program syntax and introduce one precise
behavioural defect. RuleReplay does not guess at product intent or generate a broad
mutation set automatically.

## Acceptance sequence

Each check is serialized and follows a fixed protocol:

1. resolve the real target inside the repository;
2. acquire a private per-file ownership lock;
3. require one exact `find` occurrence in a bounded UTF-8 regular file;
4. run the focused law against repaired code and require it to pass;
5. verify that the baseline command did not edit the target;
6. apply the exact mutation without a shell;
7. require a non-signalled failing exit whose output contains the affected law
   ID and every configured evidence fragment;
8. restore and byte-compare the original content and file mode in `finally`;
9. release the lock;
10. only then run the final replay and repository verification commands.

The check is `killed` only when all of those conditions hold. A passing law is
a `survived` mutation. Baseline failures, timeouts, spawn errors, ambiguous
replacements, unexpected source edits, or missing failure evidence are
`inconclusive`. Any restoration failure stops final commands regardless of
`stopOnFailure`.

Finding-scoped verification cannot be accepted with zero mutation checks or
zero final verification commands. Setting `stopOnFailure: false` may collect
more diagnostics, but it never changes a failed mutation result into accepted
verification.

## Filesystem and evidence safety

- Targets are realpath-checked against the repository; symlink escapes are
  rejected.
- Files with multiple hard links, non-UTF-8 files, and files over 5 MB fail
  closed.
- Mutations never execute through a shell.
- Focused commands inherit the same bounded timeout, process-group termination,
  and output limit as final verification.
- Original bytes and permission mode are restored after detected defects,
  surviving defects, command failures, and timeouts.
- Reports retain only relative paths and SHA-256 original/mutated hashes, never
  the source replacement text.
- Mutation locks live under `.rulereplay/mutations` and are owner-private.

The restoration guarantee covers normal completion, command failure, and
RuleReplay-managed timeout termination. No in-process `finally` can recover from a
host power loss or an unconditional kill of the verifier itself; run mutation
assurance in a quiescent worktree and inspect a stale lock before removing it
after such an interruption.
