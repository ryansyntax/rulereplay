<?php

declare(strict_types=1);

namespace RuleReplay;

final readonly class BigInteger implements \Stringable
{
    public function __construct(private string $value)
    {
        if (
            preg_match(
                '/^-?(?:0|[1-9]\d*)$/D',
                $value,
            ) !== 1
        ) {
            throw new \InvalidArgumentException(
                'A RuleReplay BigInteger requires canonical decimal text.',
            );
        }
        if ($value === '-0') {
            throw new \InvalidArgumentException(
                'A RuleReplay BigInteger cannot use negative zero.',
            );
        }
    }

    public function value(): string
    {
        return $this->value;
    }

    public function __toString(): string
    {
        return $this->value;
    }
}
