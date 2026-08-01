# PHP applications

PHP support is part of this repository but remains split across narrow,
independently publishable packages:

| Surface | Responsibility |
| --- | --- |
| `rulereplay/rulereplay` | Composer SDK, PHP law definitions, callback contexts, probes, and worker executable |
| `@rulereplay/protocol` | Versioned messages, manifests, generator descriptors, and portable values |
| `@rulereplay/php` | Persistent Node-to-PHP worker pool and Core law proxies |
| `@rulereplay/core` | Generation, shrinking, execution semantics, receipts, and replay |
| `@rulereplay/cli` | Project discovery, commands, lifecycle, and reporting |

This division keeps Core language-independent and keeps PHP dependencies out of
TypeScript-only applications. It also avoids a second implementation of
shrinking, replay, or receipts.

## Requirements and installation

RuleReplay supports PHP 8.2 through 8.5, Composer 2, and Node.js 20.11 or newer.
Install both sides of the development tool:

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
```

`vendor/bin/rulereplay` safely delegates to the project-local Node CLI. The same
commands are available through `npx rulereplay`.

## Define a project

Create `rulereplay.php` at the application root:

```php
<?php

declare(strict_types=1);

use RuleReplay\Assert;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Project;

return new Project(
    name: 'url-shortener',
    fingerprintFiles: [
        'src/Links/RedirectService.php',
    ],
    laws: [
        new Invariant(
            id: 'links.redirect-preserves-target',
            description: 'Every short link resolves to its stored target.',
            given: Generators::record([
                'slug' => Generators::string(
                    1,
                    12,
                    'abcdefghijklmnopqrstuvwxyz0123456789',
                ),
                'target' => Generators::webUrl(),
            ]),
            run: static fn (array $world): string =>
                resolveShortLink(
                    $world['slug'],
                    $world['target'],
                ),
            must: static function (InvariantContext $context): void {
                Assert::equals(
                    $context->world['target'],
                    $context->result,
                );
            },
            tags: ['critical'],
            covers: ['redirect-correctness'],
            behaviorFingerprint: 'redirect-service:v1',
        ),
    ],
);
```

RuleReplay discovers this file without configuration:

```bash
vendor/bin/rulereplay list
vendor/bin/rulereplay run
vendor/bin/rulereplay run links.redirect-preserves-target --seed 42
vendor/bin/rulereplay replay RULEREPLAY-0001
vendor/bin/rulereplay verify
```

Use `rulereplay.config.mjs` only when defaults need changing:

```js
export default {
  laws: [],
  php: {
    project: 'assurance/rulereplay.php',
    phpBinary: 'php',
    workers: 4,
    startupTimeoutMs: 10_000,
    requestTimeoutMs: 30_000,
    maxMessageBytes: 1_048_576,
  },
  runs: {
    pure: 500,
  },
};
```

Set `php: false` to disable automatic discovery. `workers` must be at least the
largest declared race contender count.

## The five laws in PHP

- `Invariant` asserts a truth for every generated world.
- `Metamorph` changes an incidental input and compares meaning before and
  after.
- `Parity` runs at least two named authorities and compares their
  observations.
- `Atomic` injects failures at named `$context->probe->hit()` calls and
  observes the resulting state.
- `Race` runs contenders on separate workers, optionally releasing named
  `$context->checkpoint()` calls through a deterministic `RaceSchedule`.

Portable generators include constants, booleans, bounded integers and floats,
strings, UUIDs, web URLs, arrays, records, tuples, alternatives, and optional
values. Generation and shrinking happen in Core; only minimal callback
invocations cross the worker boundary.

## Application and framework bootstrapping

`rulereplay.php` is ordinary PHP. It can require a framework bootstrap, resolve
services from a container, or construct repositories directly. Keep generated
worlds as portable data and let callbacks bind them to application resources.

For Laravel or Symfony, a typical project file boots the test environment once
per persistent worker and captures application services in callbacks. Atomic
callbacks should use real transactions and production probe points. Race
callbacks execute in different PHP processes, so their shared truth must be a
database, queue, filesystem primitive, or another real shared service—not a
PHP in-memory array.

Workers retain state across calls for performance. Use an `Atomic` reset
callback or application-level fixture cleanup whenever a case mutates state.
RuleReplay routes callbacks from one case to the same worker except race
contenders, which receive dedicated pool slots.

## Protocol and safety boundary

The worker uses newline-delimited JSON over stdin/stdout. It validates versions,
message fields, identifiers, sizes, and portable value tags on both sides.
Unknown messages, malformed output, oversized data, callback stdout, process
exit, timeout, and unsupported values fail closed.

Supported values are:

- `null`, booleans, finite numbers, strings, lists, and string-keyed records;
- wide integers through `RuleReplay\BigInteger`;
- binary data through `RuleReplay\Bytes` or invalid-UTF-8 PHP strings;
- `DateTimeInterface` values, normalized to UTC milliseconds;
- JSON-serializable objects whose serialized value is itself portable.

Cycles, resources, closures, unsupported objects, non-finite floats, and
ambiguous record keys are rejected. stdout is reserved for protocol messages;
use the application logger or stderr for diagnostics.

Failure receipts include the PHP version, project name, framework label,
protocol version, and project fingerprint. The fingerprint covers
`rulereplay.php`, configured `fingerprintFiles`, the nearest `composer.lock`, and
the PHP major/minor version. Add every source or generated contract that can
change a law’s behavior.

## Complete example

[`examples/php-url-shortener`](../examples/php-url-shortener/README.md) is a
runnable framework-independent SaaS example. It exercises all five laws,
failure injection, deterministic process races, CLI discovery, critical
coverage, and verification.

Two real-framework references exercise production-style containers and HTTP
routing:

- [`examples/laravel-url-shortener`](../examples/laravel-url-shortener/README.md)
  boots Laravel 12, resolves a singleton from its service container, and
  dispatches the registered route;
- [`examples/symfony-url-shortener`](../examples/symfony-url-shortener/README.md)
  boots Symfony 7.4 LTS, resolves a service from its compiled container, and
  handles a request through the kernel.
