<?php

declare(strict_types=1);

namespace RuleReplay;

final readonly class Bytes implements \Stringable
{
    public function __construct(private string $value) {}

    public function value(): string
    {
        return $this->value;
    }

    public function __toString(): string
    {
        return $this->value;
    }
}
