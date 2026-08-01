<?php

declare(strict_types=1);

namespace RuleReplay;

/**
 * Preserves JSON object keys without PHP's numeric-string array coercion.
 *
 * Non-empty protocol records with ordinary PHP array keys are exposed as
 * associative arrays. Record represents empty objects and records whose keys
 * cannot be preserved by a PHP array.
 *
 * @implements \ArrayAccess<string, mixed>
 * @implements \IteratorAggregate<string, mixed>
 */
final class Record implements
    \ArrayAccess,
    \Countable,
    \IteratorAggregate,
    \JsonSerializable
{
    /** @var array<string, array{0: string, 1: mixed}> */
    private array $values = [];

    /**
     * @param array<array-key, mixed> $values
     */
    public function __construct(array $values = [])
    {
        foreach ($values as $key => $value) {
            if (!is_string($key) || $key === '') {
                throw new \InvalidArgumentException(
                    'RuleReplay record fields require visible string keys.',
                );
            }
            $this->set($key, $value);
        }
    }

    /**
     * @param list<array{0: string, 1: mixed}> $entries
     */
    public static function fromEntries(array $entries): self
    {
        $record = new self();
        foreach ($entries as $entry) {
            [$key, $value] = $entry;
            if ($key === '' || $record->offsetExists($key)) {
                throw new \InvalidArgumentException(
                    'RuleReplay record entries require unique visible string keys.',
                );
            }
            $record->set($key, $value);
        }

        return $record;
    }

    public function offsetExists(mixed $offset): bool
    {
        $key = self::key($offset);

        return $key !== null &&
            array_key_exists(
                self::storageKey($key),
                $this->values,
            );
    }

    public function offsetGet(mixed $offset): mixed
    {
        $key = self::key($offset);
        $entry = $key === null
            ? null
            : $this->values[
                self::storageKey($key)
            ] ?? null;
        if ($entry === null) {
            throw new \OutOfBoundsException(
                'Unknown RuleReplay record field.',
            );
        }

        return $entry[1];
    }

    public function offsetSet(mixed $offset, mixed $value): void
    {
        $key = self::key($offset);
        if ($key === null || $key === '') {
            throw new \InvalidArgumentException(
                'RuleReplay record fields require visible string keys.',
            );
        }
        $this->set($key, $value);
    }

    public function offsetUnset(mixed $offset): void
    {
        $key = self::key($offset);
        if ($key !== null) {
            unset($this->values[self::storageKey($key)]);
        }
    }

    public function count(): int
    {
        return count($this->values);
    }

    /**
     * @return \Traversable<string, mixed>
     */
    public function getIterator(): \Traversable
    {
        foreach ($this->values as [$key, $value]) {
            yield $key => $value;
        }
    }

    /**
     * @return list<array{0: string, 1: mixed}>
     */
    public function entries(): array
    {
        return array_values($this->values);
    }

    /**
     * @return array<string, mixed>
     */
    public function toArray(): array
    {
        $output = [];
        foreach ($this->values as [$key, $value]) {
            if (!self::preservesArrayKey($key)) {
                throw new \LogicException(
                    "RuleReplay record key \"{$key}\" cannot be preserved in a PHP array; use Record directly.",
                );
            }
            $output[$key] = $value;
        }

        return $output;
    }

    public function jsonSerialize(): object
    {
        $output = new \stdClass();
        foreach ($this->values as [$key, $value]) {
            $output->{$key} = $value;
        }

        return $output;
    }

    private function set(string $key, mixed $value): void
    {
        $this->values[self::storageKey($key)] = [
            $key,
            $value,
        ];
    }

    private static function key(mixed $value): ?string
    {
        return is_string($value) ? $value : null;
    }

    private static function storageKey(string $key): string
    {
        return ':' . $key;
    }

    private static function preservesArrayKey(
        string $key,
    ): bool {
        return preg_match(
            '/^(?:0|-?[1-9]\d*)$/D',
            $key,
        ) !== 1 ||
            filter_var(
                $key,
                FILTER_VALIDATE_INT,
            ) === false;
    }
}
