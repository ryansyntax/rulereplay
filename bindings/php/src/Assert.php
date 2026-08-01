<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Protocol\ValueCodec;

final class Assert
{
    private function __construct() {}

    public static function true(
        bool $condition,
        string $message = 'Expected condition to be true.',
    ): void {
        if (!$condition) {
            throw new AssertionFailed($message);
        }
    }

    public static function false(
        bool $condition,
        string $message = 'Expected condition to be false.',
    ): void {
        if ($condition) {
            throw new AssertionFailed($message);
        }
    }

    public static function equals(
        mixed $expected,
        mixed $actual,
        string $message = 'Expected values to be equal.',
    ): void {
        $left = ValueCodec::toJson($expected);
        $right = ValueCodec::toJson($actual);
        if ($left !== $right) {
            throw new AssertionFailed(
                $message . "\nExpected: {$left}\nActual: {$right}",
            );
        }
    }

    /**
     * @param array<mixed>|\Countable $actual
     */
    public static function count(
        int $expected,
        array|\Countable $actual,
        string $message = 'Unexpected collection size.',
    ): void {
        $count = count($actual);
        if ($count !== $expected) {
            throw new AssertionFailed(
                "{$message} Expected {$expected}, received {$count}.",
            );
        }
    }
}
