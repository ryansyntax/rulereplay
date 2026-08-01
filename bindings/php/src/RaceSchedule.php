<?php

declare(strict_types=1);

namespace RuleReplay;

final readonly class RaceSchedule
{
    /**
     * @param list<array{contender: int, checkpoint: string}> $turns
     */
    public function __construct(
        public string $name,
        public array $turns,
        public int $timeoutMs = 5_000,
    ) {
        if (trim($name) === '' || trim($name) !== $name) {
            throw new \InvalidArgumentException(
                'A RuleReplay race schedule requires a visible, unpadded name.',
            );
        }
        if ($turns === []) {
            throw new \InvalidArgumentException(
                'A RuleReplay race schedule requires at least one turn.',
            );
        }
        if ($timeoutMs < 1) {
            throw new \InvalidArgumentException(
                'A RuleReplay race schedule timeout must be positive.',
            );
        }
        foreach ($turns as $turn) {
            if (!self::isTurn($turn)) {
                throw new \InvalidArgumentException(
                    'Every RuleReplay race schedule turn requires a non-negative contender and visible, unpadded checkpoint.',
                );
            }
        }
    }

    /**
     * @return array{
     *   version: 1,
     *   name: string,
     *   timeoutMs: int,
     *   turns: list<array{contender: int, checkpoint: string}>
     * }
     */
    public function manifest(): array
    {
        return [
            'version' => 1,
            'name' => $this->name,
            'timeoutMs' => $this->timeoutMs,
            'turns' => $this->turns,
        ];
    }

    private static function isTurn(mixed $value): bool
    {
        return is_array($value) &&
            isset(
                $value['contender'],
                $value['checkpoint'],
            ) &&
            is_int($value['contender']) &&
            $value['contender'] >= 0 &&
            is_string($value['checkpoint']) &&
            trim($value['checkpoint']) !== '' &&
            trim($value['checkpoint']) ===
                $value['checkpoint'];
    }
}
