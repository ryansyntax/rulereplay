<?php

declare(strict_types=1);

namespace RuleReplay\Context;

final readonly class ParityContext
{
    /**
     * @param array<string, mixed> $results
     * @param array<string, mixed> $observations
     */
    public function __construct(
        public mixed $world,
        public array $results,
        public array $observations,
        public RunContext $context,
    ) {}
}
