<?php

declare(strict_types=1);

use RuleReplay\Context\InvariantContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Project;

return new Project(
    name: 'php-sdk-reliability-fixture',
    laws: [
        new Invariant(
            id: 'php.worker-times-out',
            given: Generators::constant(null),
            run: static function (): null {
                usleep(250_000);

                return null;
            },
            must: static fn(InvariantContext $context): null => null,
        ),
        new Invariant(
            id: 'php.stdout-noise-fails-closed',
            given: Generators::constant(null),
            run: static function (): null {
                echo "application output on the protocol channel\n";

                return null;
            },
            must: static fn(InvariantContext $context): null => null,
        ),
    ],
);
