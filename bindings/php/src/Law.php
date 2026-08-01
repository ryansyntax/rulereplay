<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\RunContext;

abstract class Law
{
    private ?string $source = null;

    /**
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    protected function __construct(
        public readonly string $id,
        public readonly GeneratorDefinition $given,
        public readonly ?string $description = null,
        public readonly array $tags = [],
        public readonly array $covers = [],
        public readonly array $tiers = [],
        public readonly mixed $behaviorFingerprint = null,
    ) {
        if (
            preg_match(
                '/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/D',
                $id,
            ) !== 1
        ) {
            throw new \InvalidArgumentException(
                "Invalid RuleReplay law id \"{$id}\".",
            );
        }
        if ($description !== null && trim($description) === '') {
            throw new \InvalidArgumentException(
                "RuleReplay law \"{$id}\" has an empty description.",
            );
        }
        self::validateStrings($tags, 'tags');
        self::validateStrings($covers, 'covers');
    }

    final public function bindSource(string $source): void
    {
        if ($this->source !== null && $this->source !== $source) {
            throw new \LogicException(
                "RuleReplay law \"{$this->id}\" is already bound to another source.",
            );
        }
        $this->source = $source;
    }

    /**
     * @return array<string, mixed>
     */
    abstract public function manifest(): array;

    /**
     * @param array<string, mixed> $payload
     */
    abstract public function invoke(
        string $callback,
        array $payload,
        RunContext $context,
    ): mixed;

    /**
     * @return array<string, mixed>
     */
    protected function commonManifest(string $kind): array
    {
        return [
            'protocolVersion' => 1,
            'kind' => $kind,
            'id' => $this->id,
            'given' => $this->given->descriptor(),
            ...($this->description === null
                ? []
                : ['description' => $this->description]),
            ...($this->tags === [] ? [] : ['tags' => $this->tags]),
            ...($this->covers === [] ? [] : ['covers' => $this->covers]),
            ...($this->tiers === [] ? [] : ['tiers' => $this->tiers]),
            ...($this->source === null ? [] : ['source' => $this->source]),
            ...($this->behaviorFingerprint === null
                ? []
                : [
                    'behaviorFingerprint' =>
                        $this->behaviorFingerprint,
                ]),
        ];
    }

    /**
     * @param array<string, mixed> $payload
     */
    protected static function field(
        array $payload,
        string $field,
    ): mixed {
        if (!array_key_exists($field, $payload)) {
            throw new \InvalidArgumentException(
                "Remote RuleReplay invocation is missing \"{$field}\".",
            );
        }

        return $payload[$field];
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return array<string, mixed>
     */
    protected static function recordField(
        array $payload,
        string $field,
    ): array {
        $value = self::field($payload, $field);
        if ($value instanceof Record) {
            return $value->toArray();
        }
        if (!is_array($value) || array_is_list($value)) {
            throw new \InvalidArgumentException(
                "Remote RuleReplay invocation field \"{$field}\" must be a record.",
            );
        }
        $record = [];
        foreach ($value as $key => $item) {
            if (!is_string($key) || $key === '') {
                throw new \InvalidArgumentException(
                    "Remote RuleReplay invocation field \"{$field}\" has an invalid record key.",
                );
            }
            $record[$key] = $item;
        }

        return $record;
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return list<string>
     */
    protected static function stringListField(
        array $payload,
        string $field,
    ): array {
        $value = self::field($payload, $field);
        if (!is_array($value) || !array_is_list($value)) {
            throw new \InvalidArgumentException(
                "Remote RuleReplay invocation field \"{$field}\" must be a list.",
            );
        }
        $strings = [];
        foreach ($value as $item) {
            if (!is_string($item)) {
                throw new \InvalidArgumentException(
                    "Remote RuleReplay invocation field \"{$field}\" must contain strings.",
                );
            }
            $strings[] = $item;
        }

        return $strings;
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return list<array<string, mixed>>
     */
    protected static function recordListField(
        array $payload,
        string $field,
    ): array {
        $value = self::field($payload, $field);
        if (!is_array($value) || !array_is_list($value)) {
            throw new \InvalidArgumentException(
                "Remote RuleReplay invocation field \"{$field}\" must be a list.",
            );
        }
        $records = [];
        foreach ($value as $item) {
            if ($item instanceof Record) {
                $records[] = $item->toArray();

                continue;
            }
            if (!is_array($item) || array_is_list($item)) {
                throw new \InvalidArgumentException(
                    "Remote RuleReplay invocation field \"{$field}\" must contain records.",
                );
            }
            $record = [];
            foreach ($item as $key => $entry) {
                if (!is_string($key) || $key === '') {
                    throw new \InvalidArgumentException(
                        "Remote RuleReplay invocation field \"{$field}\" has an invalid record key.",
                    );
                }
                $record[$key] = $entry;
            }
            $records[] = $record;
        }

        return $records;
    }

    /**
     * @param array<string, mixed> $payload
     *
     * @return null|array<string, mixed>
     */
    protected static function nullableRecordField(
        array $payload,
        string $field,
    ): ?array {
        if (
            !array_key_exists($field, $payload) ||
            $payload[$field] === null
        ) {
            return null;
        }

        return self::recordField($payload, $field);
    }

    protected static function closure(callable $callback): \Closure
    {
        return $callback instanceof \Closure
            ? $callback
            : \Closure::fromCallable($callback);
    }

    /**
     * @param list<string> $values
     */
    private static function validateStrings(
        array $values,
        string $field,
    ): void {
        foreach ($values as $value) {
            if (!self::isVisibleString($value)) {
                throw new \InvalidArgumentException(
                    "RuleReplay law {$field} require non-empty, unpadded strings.",
                );
            }
        }
        if (count(array_unique($values)) !== count($values)) {
            throw new \InvalidArgumentException(
                "RuleReplay law {$field} cannot contain duplicates.",
            );
        }
    }

    private static function isVisibleString(
        mixed $value,
    ): bool {
        return is_string($value) &&
            trim($value) === $value &&
            $value !== '';
    }
}
