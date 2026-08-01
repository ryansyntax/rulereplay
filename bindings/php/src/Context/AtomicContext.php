<?php

declare(strict_types=1);

namespace RuleReplay\Context;

final readonly class AtomicContext
{
    /**
     * @param list<array<string, mixed>> $attempts
     */
    public function __construct(
        public mixed $world,
        public mixed $initial,
        public mixed $success,
        public mixed $result,
        public array $attempts,
        public RunContext $context,
    ) {}
}
