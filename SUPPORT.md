# Support policy

RuleReplay is an open-source, pre-1.0 project. Community support is provided on a
best-effort basis and does not include an uptime or response-time guarantee.

## Where to ask

- Use a repository discussion for usage questions, law-design guidance, and
  integration ideas.
- Open a bug report for reproducible behavior that contradicts the
  documentation.
- Open a feature proposal for a concrete guarantee that existing extension
  points cannot express.
- Follow [SECURITY.md](SECURITY.md) for anything that may expose data, escape a
  boundary, or compromise publication. Never post those details publicly.

Before opening a report, search existing issues and run the latest release if
possible.

## What to include

Provide:

- RuleReplay package names and exact versions;
- Node, PHP, database, browser, and framework versions as relevant;
- the law kind, execution tier, and sanitized configuration;
- a minimal reproduction or replay command;
- a redacted receipt when one exists;
- expected behavior, observed behavior, and cleanup state.

Never attach production credentials, customer data, raw database dumps, or
unredacted receipts.

## Version support

The latest published pre-1.0 version receives fixes. Older pre-1.0 versions are
not maintained. Compatibility is guaranteed only for the ranges documented in
[Compatibility](docs/compatibility.md) and exercised by the repository matrix.

Adapter support means RuleReplay validates its own contract against the listed
dependency versions. It does not extend the upstream support lifetime of
Node.js, PHP, PostgreSQL, Laravel, Symfony, Playwright, Vitest, XState, or any
other dependency.

## Maintainer triage

Maintainers classify reports as:

- **security** — moved immediately to private disclosure;
- **confirmed bug** — reproducible behavior inside a supported contract;
- **documentation** — behavior is sound but guidance is missing or unclear;
- **feature** — new capability or extension proposal;
- **application support** — the issue belongs to the consuming application;
- **upstream** — the root cause belongs to another dependency.

Support may close incomplete or inactive reports after requesting the missing
reproduction. A closed report can be reopened when that information is
available.
