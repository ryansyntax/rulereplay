# @rulereplay/php

## 0.2.0

### Minor Changes

- Add native PHP law authoring, a versioned language-neutral worker protocol,
  persistent PHP worker pools, first-class CLI discovery, and asynchronous race
  winner classification.
- Rename the complete public project surface to RuleReplay, including package
  scopes, CLI commands, configuration and storage paths, environment variables,
  protocol markers, PHP namespaces, receipts, and documentation.

### Patch Changes

- Treat manifest discovery as startup work so deliberately short callback
  timeouts cannot terminate a healthy PHP worker while its project manifest is
  loading.
- Support PHP 8.5 without deprecated `SplObjectStorage` method calls.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @rulereplay/core@0.2.0
  - @rulereplay/protocol@0.2.0
