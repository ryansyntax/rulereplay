<?php

declare(strict_types=1);

namespace RuleReplay\Context;

final readonly class RaceContext
{
    /**
     * @param list<array<string, mixed>> $outcomes
     * @param list<array<string, mixed>> $winners
     * @param list<array<string, mixed>> $losers
     * @param null|array<string, mixed>  $schedule
     */
    public function __construct(
        public mixed $world,
        public array $outcomes,
        public array $winners,
        public array $losers,
        public mixed $observation,
        public ?array $schedule,
        public RunContext $context,
    ) {}
}
