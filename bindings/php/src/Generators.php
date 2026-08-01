<?php

declare(strict_types=1);

namespace RuleReplay;

final class Generators
{
    private function __construct() {}

    public static function constant(mixed $value): GeneratorDefinition
    {
        return new GeneratorDefinition([
            'type' => 'constant',
            'value' => $value,
        ]);
    }

    public static function boolean(): GeneratorDefinition
    {
        return new GeneratorDefinition(['type' => 'boolean']);
    }

    public static function integer(
        int $min = -2_147_483_648,
        int $max = 2_147_483_647,
    ): GeneratorDefinition {
        if ($min > $max) {
            throw new \InvalidArgumentException(
                'A RuleReplay integer generator requires min <= max.',
            );
        }

        return new GeneratorDefinition([
            'type' => 'integer',
            'min' => $min,
            'max' => $max,
        ]);
    }

    public static function float(
        float $min = -1_000_000.0,
        float $max = 1_000_000.0,
    ): GeneratorDefinition {
        if (!is_finite($min) || !is_finite($max) || $min > $max) {
            throw new \InvalidArgumentException(
                'A RuleReplay float generator requires finite min <= max.',
            );
        }

        return new GeneratorDefinition([
            'type' => 'float',
            'min' => $min,
            'max' => $max,
        ]);
    }

    public static function string(
        int $minLength = 0,
        int $maxLength = 64,
        ?string $alphabet = null,
    ): GeneratorDefinition {
        if ($minLength < 0 || $maxLength < $minLength) {
            throw new \InvalidArgumentException(
                'A RuleReplay string generator requires 0 <= minLength <= maxLength.',
            );
        }
        if ($alphabet !== null && $alphabet === '') {
            throw new \InvalidArgumentException(
                'A RuleReplay string generator alphabet must not be empty.',
            );
        }
        if ($alphabet !== null) {
            $characters = preg_split(
                '//u',
                $alphabet,
                -1,
                PREG_SPLIT_NO_EMPTY,
            );
            if (
                $characters === false ||
                count(array_unique($characters)) !== count($characters)
            ) {
                throw new \InvalidArgumentException(
                    'A RuleReplay string generator alphabet must contain unique Unicode characters.',
                );
            }
        }

        return new GeneratorDefinition([
            'type' => 'string',
            'minLength' => $minLength,
            'maxLength' => $maxLength,
            ...($alphabet === null ? [] : ['alphabet' => $alphabet]),
        ]);
    }

    public static function uuid(): GeneratorDefinition
    {
        return new GeneratorDefinition(['type' => 'uuid']);
    }

    public static function webUrl(): GeneratorDefinition
    {
        return new GeneratorDefinition(['type' => 'web-url']);
    }

    public static function array(
        GeneratorDefinition $items,
        int $minLength = 0,
        int $maxLength = 10,
    ): GeneratorDefinition {
        if ($minLength < 0 || $maxLength < $minLength) {
            throw new \InvalidArgumentException(
                'A RuleReplay array generator requires 0 <= minLength <= maxLength.',
            );
        }

        return new GeneratorDefinition([
            'type' => 'array',
            'items' => $items->descriptor(),
            'minLength' => $minLength,
            'maxLength' => $maxLength,
        ]);
    }

    /**
     * @param array<string, GeneratorDefinition> $fields
     */
    public static function record(array $fields): GeneratorDefinition
    {
        $descriptors = [];
        foreach ($fields as $name => $field) {
            if (!self::isRecordField($name, $field)) {
                throw new \InvalidArgumentException(
                    'RuleReplay record fields require visible string keys and generator values.',
                );
            }
            $descriptors[$name] = $field->descriptor();
        }

        return new GeneratorDefinition([
            'type' => 'record',
            'fields' => $descriptors === []
                ? new Record()
                : $descriptors,
        ]);
    }

    public static function tuple(
        GeneratorDefinition ...$items,
    ): GeneratorDefinition {
        return new GeneratorDefinition([
            'type' => 'tuple',
            'items' => array_map(
                static fn(GeneratorDefinition $item): array =>
                    $item->descriptor(),
                $items,
            ),
        ]);
    }

    public static function oneOf(
        GeneratorDefinition ...$variants,
    ): GeneratorDefinition {
        if ($variants === []) {
            throw new \InvalidArgumentException(
                'A RuleReplay oneOf generator requires at least one variant.',
            );
        }

        return new GeneratorDefinition([
            'type' => 'one-of',
            'variants' => array_map(
                static fn(GeneratorDefinition $variant): array =>
                    $variant->descriptor(),
                $variants,
            ),
        ]);
    }

    public static function option(
        GeneratorDefinition $value,
        mixed $nil = null,
        float $frequency = 0.25,
    ): GeneratorDefinition {
        if ($frequency <= 0.0 || $frequency >= 1.0) {
            throw new \InvalidArgumentException(
                'A RuleReplay option frequency must be between zero and one.',
            );
        }

        return new GeneratorDefinition([
            'type' => 'option',
            'value' => $value->descriptor(),
            'nil' => $nil,
            'frequency' => $frequency,
        ]);
    }

    private static function isRecordField(
        mixed $name,
        mixed $field,
    ): bool {
        return is_string($name) &&
            $name !== '' &&
            $field instanceof GeneratorDefinition;
    }
}
