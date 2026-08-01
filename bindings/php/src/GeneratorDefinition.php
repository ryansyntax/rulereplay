<?php

declare(strict_types=1);

namespace RuleReplay;

final readonly class GeneratorDefinition
{
    /**
     * @param array<string, mixed> $descriptor
     */
    public function __construct(private array $descriptor)
    {
        if (!isset($descriptor['type']) || !is_string($descriptor['type'])) {
            throw new \InvalidArgumentException(
                'A RuleReplay generator requires a string type.',
            );
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function descriptor(): array
    {
        return $this->descriptor;
    }
}
