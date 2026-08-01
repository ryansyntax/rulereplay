# Compatibility

RuleReplay publishes one support contract in
[`config/compatibility.json`](../config/compatibility.json). Package manifests,
consumer verification, CI, and this document use the same bounds.

| Surface | Supported | CI coverage |
| --- | --- | --- |
| Node.js | 20.11 or newer | 20.11.1, 22.x, and 24.x |
| PHP | 8.2 through 8.5 | every minor from 8.2 to 8.5 |
| TypeScript | 5.7 through 7.x | 5.7.3, 6.0.3, and 7.0.2 |
| Vitest | 3.x and 4.x | 3.2.7 and 4.1.10 |
| XState | 5.20.2 or newer within v5 | 5.20.2 and 5.32.5 |
| Playwright | 1.45 or newer within v1 | 1.45.3 and 1.62.0 |
| PostgreSQL | 15 through 18 | every major from 15 to 18 |
| MySQL | 8.0 and 8.4 LTS | 8.0 and 8.4 |

The TypeScript bound applies to published declarations and consuming projects.
`@rulereplay/agent` deliberately installs the exact TypeScript 6.0.3 parser it was
tested against. This isolates its AST analysis from the consuming compiler:
TypeScript 7 exposes a different unstable compiler API and cannot silently
replace the agent parser through npm deduplication. Framework-independent
packages do not load TypeScript at runtime. Vitest, XState, and Playwright
remain optional and are installed only with their corresponding RuleReplay
adapters.

PHP is required only for the `rulereplay/rulereplay` SDK and `@rulereplay/php`
integration. Its compatibility job lints the complete SDK and example,
validates both Composer manifests, exercises the duplex worker protocol, and
runs all five law kinds through the built CLI on every supported PHP minor.

MySQL support means Oracle MySQL, not MariaDB. The MySQL compatibility jobs run
the disposable lifecycle, migration/checksum proof, InnoDB atomic rollback,
and overlapping-client race tests against both supported release lines.
`@rulereplay/mysql` carries the tested `mysql2` 3.x driver dependency and npm
deduplicates a compatible application installation.

## Tested stacks

CI installs the built package tarballs into eight isolated consumers. The minimum
stack combines the lower supported versions, the bridge stack exercises
TypeScript 6 on Node 22, and the current stack uses the repository’s pinned
versions on Node 24. Each consumer compiles with strict type checking and without
`skipLibCheck`, then runs against its installed tarballs. PostgreSQL majors and
MySQL release lines are tested separately against disposable live databases.

This is intentionally a stack matrix rather than a full Cartesian product.
Tooling projects can impose their own constraints—for example, a new Vitest
major may require a newer compiler even when RuleReplay itself remains compatible
with the older compiler.

## Support policy

- Lower bounds are executable commitments and remain in CI.
- The newest supported major is pinned in the current stack.
- Intermediate compiler and runtime majors are represented by the bridge stack.
- An upper bound is widened only after its consumer and focused adapter tests
  pass.
- A supported PostgreSQL major is removed only in a RuleReplay major release.
- A supported MySQL release line is removed only in a RuleReplay major release.
- Security and correctness fixes target every supported range when technically
  possible; an upstream incompatibility is documented rather than hidden with
  `skipLibCheck`.

Run the local contract and current consumer checks with:

```bash
npm run verify:compatibility
npm run test:consumers
npm run test:php
```
