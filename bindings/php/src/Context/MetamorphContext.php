<?php

declare(strict_types=1);

namespace RuleReplay\Context;

final readonly class MetamorphContext
{
    /**
     * @param list<string> $transformations
     */
    public function __construct(
        public mixed $world,
        public mixed $changedWorld,
        public mixed $beforeResult,
        public mixed $afterResult,
        public mixed $before,
        public mixed $after,
        public array $transformations,
        public RunContext $context,
    ) {}
}
