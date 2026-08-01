<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

interface EventChannel
{
    /**
     * @param array<string, mixed> $data
     */
    public function emit(string $event, array $data): mixed;
}
