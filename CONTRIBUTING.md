# Contributing to RuleReplay

Thank you for helping improve RuleReplay. Contributions are welcome across the
execution kernel, integrations, PHP SDK, protocol, documentation, examples, and
assurance tests.

Participation is governed by the
[Code of Conduct](CODE_OF_CONDUCT.md). Security-sensitive findings must follow
the private process in [SECURITY.md](SECURITY.md).

## Development setup

Install:

- Node.js 20.11 or newer;
- npm 11 or the npm version bundled with a supported Node release;
- PHP 8.2 through 8.5 and Composer 2 for PHP work;
- PostgreSQL 15–18 for live database verification;
- Chromium through Playwright for live browser verification.

Then run:

```bash
npm ci
npm run verify
```

The root verification command installs the locked PHP development tools and
runs formatting, static analysis, PHPUnit, worker integration tests, package
builds, compatibility checks, release audits, and brief traceability.

For focused work:

```bash
npm run test:watch
npm run test:php
npm run test:consumers
composer --working-dir=bindings/php quality
```

## Making a change

Keep each pull request focused on one coherent outcome:

1. add a failing regression test or conformance fixture;
2. implement the smallest complete change;
3. test error paths and cleanup, not only the happy path;
4. update public documentation and examples when behavior changes;
5. add a Changeset for any package-facing change;
6. run the relevant focused suite, then the complete verification suite.

Create release intent with:

```bash
npm run changeset
```

All public npm packages use one fixed version. The Composer SDK is published at
that same version, so a protocol or PHP-facing change must describe both sides
when applicable.

## Design standards

- Preserve the five-law vocabulary. Add a new law primitive only when a
  guarantee cannot be expressed as invariant, metamorph, parity, atomic, or
  race.
- Keep dependencies pointing inward. Integrations may depend on Core; Core must
  not depend on integrations.
- Validate external data at its boundary and fail closed on unknown fields,
  malformed values, incomplete cleanup, or ambiguous authority.
- Keep generated worlds portable, cloneable, shrinkable, redacted, and
  replayable.
- Use product-language names for laws, authorities, probes, checkpoints, and
  transformations.
- Preserve deterministic seeds, shrinking paths, and receipt replay.
- Avoid compatibility aliases, speculative abstractions, and hidden global
  state.
- Do not add a suppression or static-analysis baseline in place of fixing a
  type boundary.

Read [Architecture](docs/architecture.md) before changing package ownership or
execution lifecycle behavior.

## Testing expectations

Changes should be verified at the narrowest meaningful layer and at the public
boundary they affect:

- unit tests for pure validation and semantics;
- integration tests for workers, databases, browser adapters, and cleanup;
- packed-consumer tests for package exports and dependency metadata;
- protocol conformance fixtures for language bridges;
- mutation or regression assurance for previously escaped failures;
- runnable reference projects for framework-facing workflows.

Tests must be deterministic. Do not fix flakes by retrying assertions or hiding
timeouts. Bound real concurrency, external resources, process groups, and
cleanup explicitly.

## Pull requests

A reviewable pull request:

- explains the user-visible guarantee being changed;
- links an issue when one exists;
- lists the verification commands that passed;
- calls out compatibility, receipt-schema, protocol, or migration effects;
- contains no secrets, credentials, generated evidence, vendor directories, or
  unrelated formatting churn.

Maintainers may ask to split a change when independent concerns cannot be
reviewed or released safely together.
