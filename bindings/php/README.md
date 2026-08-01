# rulereplay/rulereplay

Native PHP law definitions and the persistent worker runtime for RuleReplay.

## Install

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
```

PHP authors write `rulereplay.php`; the Composer binary delegates normal CLI
commands to the locally installed Node runner:

```bash
vendor/bin/rulereplay run
vendor/bin/rulereplay replay RULEREPLAY-0001
vendor/bin/rulereplay verify
```

The default project file is discovered automatically.

```php
<?php

declare(strict_types=1);

use RuleReplay\Assert;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Project;

return new Project(
    name: 'billing-service',
    laws: [
        new Invariant(
            id: 'billing.total-never-negative',
            given: Generators::integer(0, 10_000),
            run: static fn (int $subtotal): int =>
                max(0, $subtotal - 500),
            must: static function (InvariantContext $context): void {
                Assert::true($context->result >= 0);
            },
        ),
    ],
);
```

The SDK exposes all five law definitions (`Invariant`, `Metamorph`, `Parity`,
`Atomic`, and `Race`), portable generators, assertion helpers, failpoint
probes, deterministic race checkpoints, and typed callback contexts.

The worker protocol reserves stdout. Callbacks that print fail closed; normal
application logging should use stderr or the application's logger. Callback
inputs and outputs must use portable scalar, list, record, date, byte, and
integer values.

Requires PHP 8.2 through 8.5. See the repository’s PHP integration guide and
runnable URL-shortener example for complete usage.

## SDK development

Install development dependencies and run every PHP quality gate:

```bash
composer install
composer quality
```

`composer quality` checks PER Coding Style 2.0 formatting, runs PHPStan at
maximum strictness without a baseline, executes the PHPUnit unit suite, and
runs the worker-level integration suite. Use `composer format` to apply the
canonical formatting automatically.
