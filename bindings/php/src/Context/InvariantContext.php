<?php

declare(strict_types=1);

namespace RuleReplay\Context;

final readonly class InvariantContext
{
    public function __construct(
        public mixed $world,
        public mixed $result,
        public mixed $observation,
        public RunContext $context,
    ) {}
}
