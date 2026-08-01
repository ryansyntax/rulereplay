<?php

declare(strict_types=1);

use RuleReplay\Assert;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Project;

return new Project(
    name: 'php-sdk-failing-fixture',
    laws: [
        new Invariant(
            id: 'php.invariant-shrinks-and-replays',
            given: Generators::integer(1, 100),
            run: static fn(int $world): int => $world,
            must: static function (InvariantContext $context): void {
                Assert::equals(
                    0,
                    $context->result,
                    'Expected the deliberately broken result to be zero.',
                );
            },
        ),
    ],
);
