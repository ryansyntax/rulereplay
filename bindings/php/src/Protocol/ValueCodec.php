<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

use RuleReplay\BigInteger;
use RuleReplay\Bytes;
use RuleReplay\Record;

final class ValueCodec
{
    private const TAG = '$ruleReplayProtocol';
    private const MAX_DEPTH = 64;
    private const JS_MAX_SAFE_INTEGER = 9_007_199_254_740_991;

    private function __construct() {}

    public static function encode(mixed $value): mixed
    {
        return self::encodeValue(
            $value,
            0,
            new \SplObjectStorage(),
        );
    }

    public static function decode(mixed $value): mixed
    {
        return self::decodeValue($value, 0);
    }

    public static function toJson(mixed $value): string
    {
        return json_encode(
            self::encode($value),
            JSON_THROW_ON_ERROR |
                JSON_UNESCAPED_SLASHES |
                JSON_UNESCAPED_UNICODE |
                JSON_PRESERVE_ZERO_FRACTION,
            self::MAX_DEPTH + 4,
        );
    }

    public static function fromJson(string $json): mixed
    {
        return self::decode(
            json_decode(
                $json,
                false,
                self::MAX_DEPTH + 4,
                JSON_THROW_ON_ERROR,
            ),
        );
    }

    /**
     * @param \SplObjectStorage<object, mixed> $ancestors
     */
    private static function encodeValue(
        mixed $value,
        int $depth,
        \SplObjectStorage $ancestors,
    ): mixed {
        self::assertDepth($depth);
        if ($value === null || is_bool($value)) {
            return $value;
        }
        if (is_string($value)) {
            return preg_match('//u', $value) === 1
                ? $value
                : self::tag('bytes', base64_encode($value));
        }
        if (is_int($value)) {
            return abs($value) > self::JS_MAX_SAFE_INTEGER
                ? self::tag('bigint', (string) $value)
                : $value;
        }
        if (is_float($value)) {
            if (!is_finite($value)) {
                throw new ProtocolException(
                    'RuleReplay protocol numbers must be finite.',
                );
            }
            if (
                json_encode(
                    $value,
                    JSON_PRESERVE_ZERO_FRACTION,
                ) === '-0.0'
            ) {
                return self::tag('number', '-0');
            }

            return $value;
        }
        if ($value instanceof BigInteger) {
            return self::tag('bigint', $value->value());
        }
        if ($value instanceof Bytes) {
            return self::tag(
                'bytes',
                base64_encode($value->value()),
            );
        }
        if ($value instanceof \DateTimeInterface) {
            $date = \DateTimeImmutable::createFromInterface($value)
                ->setTimezone(new \DateTimeZone('UTC'));
            $rendered = $date->format(
                'Y-m-d\TH:i:s.v\Z',
            );
            if (
                preg_match(
                    '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/D',
                    $rendered,
                ) !== 1
            ) {
                throw new ProtocolException(
                    'RuleReplay protocol dates require a four-digit UTC year.',
                );
            }

            return self::tag(
                'date',
                $rendered,
            );
        }
        if ($value instanceof Record) {
            return self::encodeEntries(
                $value->entries(),
                $depth,
                $ancestors,
            );
        }
        if (is_array($value)) {
            if (array_is_list($value)) {
                return array_map(
                    static fn(mixed $item): mixed =>
                        self::encodeValue(
                            $item,
                            $depth + 1,
                            $ancestors,
                        ),
                    $value,
                );
            }

            return self::encodeRecord(
                $value,
                $depth,
                $ancestors,
            );
        }
        if (is_object($value)) {
            if ($ancestors->offsetExists($value)) {
                throw new ProtocolException(
                    'RuleReplay protocol values cannot contain cycles.',
                );
            }
            $ancestors->offsetSet($value);

            try {
                if ($value instanceof \JsonSerializable) {
                    return self::encodeValue(
                        $value->jsonSerialize(),
                        $depth + 1,
                        $ancestors,
                    );
                }
                if ($value instanceof \stdClass) {
                    $entries = [];
                    foreach (
                        get_object_vars($value) as $key => $item
                    ) {
                        $entries[] = [
                            (string) $key,
                            $item,
                        ];
                    }

                    return self::encodeEntries(
                        $entries,
                        $depth,
                        $ancestors,
                    );
                }

                throw new ProtocolException(
                    'RuleReplay protocol values do not support object type "' .
                    $value::class .
                    '".',
                );
            } finally {
                $ancestors->offsetUnset($value);
            }
        }

        throw new ProtocolException(
            'Unsupported RuleReplay protocol value.',
        );
    }

    /**
     * @param array<array-key, mixed>          $value
     * @param \SplObjectStorage<object, mixed> $ancestors
     */
    private static function encodeRecord(
        array $value,
        int $depth,
        \SplObjectStorage $ancestors,
    ): \stdClass {
        $entries = [];
        foreach ($value as $key => $item) {
            if (!self::isRecordKey($key)) {
                throw new ProtocolException(
                    'RuleReplay protocol records require visible string keys.',
                );
            }
            $entries[] = [$key, $item];
        }

        return self::encodeEntries(
            $entries,
            $depth,
            $ancestors,
        );
    }

    /**
     * @param list<array{0: string, 1: mixed}> $entries
     * @param \SplObjectStorage<object, mixed> $ancestors
     */
    private static function encodeEntries(
        array $entries,
        int $depth,
        \SplObjectStorage $ancestors,
    ): \stdClass {
        $output = new \stdClass();
        $taggedEntries = [];
        $reserved = false;
        foreach ($entries as [$key, $item]) {
            if (!self::isRecordKey($key)) {
                throw new ProtocolException(
                    'RuleReplay protocol records require visible string keys.',
                );
            }
            $encoded = self::encodeValue(
                $item,
                $depth + 1,
                $ancestors,
            );
            $output->{$key} = $encoded;
            $taggedEntries[] = [$key, $encoded];
            $reserved = $reserved || $key === self::TAG;
        }
        if ($reserved) {
            usort(
                $taggedEntries,
                static fn(array $left, array $right): int =>
                    strcmp($left[0], $right[0]),
            );

            return self::tag(
                'object',
                $taggedEntries,
            );
        }

        return $output;
    }

    private static function isRecordKey(
        mixed $value,
    ): bool {
        return is_string($value) && $value !== '';
    }

    private static function decodeValue(
        mixed $value,
        int $depth,
    ): mixed {
        self::assertDepth($depth);
        if (
            $value === null ||
            is_bool($value) ||
            is_int($value) ||
            is_float($value) ||
            is_string($value)
        ) {
            if (is_float($value) && !is_finite($value)) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol number.',
                );
            }
            if (
                (is_int($value) || is_float($value)) &&
                floor((float) $value) === (float) $value &&
                abs((float) $value) >
                    self::JS_MAX_SAFE_INTEGER
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol integer.',
                );
            }

            return $value;
        }
        if (is_array($value)) {
            if (!array_is_list($value)) {
                throw new ProtocolException(
                    'Decoded RuleReplay protocol arrays must be lists.',
                );
            }

            return array_map(
                static fn(mixed $item): mixed =>
                    self::decodeValue($item, $depth + 1),
                $value,
            );
        }
        if (!$value instanceof \stdClass) {
            throw new ProtocolException(
                'Invalid RuleReplay protocol value.',
            );
        }

        $fields = get_object_vars($value);
        if (array_key_exists(self::TAG, $fields)) {
            if (count($fields) !== 1) {
                throw new ProtocolException(
                    'RuleReplay protocol records must escape the reserved protocol field.',
                );
            }

            return self::decodeTag(
                $fields[self::TAG],
                $depth + 1,
            );
        }
        $entries = [];
        foreach (
            get_object_vars($value) as $key => $item
        ) {
            $key = (string) $key;
            if ($key === '') {
                throw new ProtocolException(
                    'RuleReplay protocol records require visible string keys.',
                );
            }
            $entries[] = [
                $key,
                self::decodeValue(
                    $item,
                    $depth + 1,
                ),
            ];
        }

        return self::decodedRecord($entries);
    }

    private static function decodeTag(
        mixed $payload,
        int $depth,
    ): mixed {
        if (
            !is_array($payload) ||
            !array_is_list($payload) ||
            !isset($payload[0]) ||
            !is_string($payload[0])
        ) {
            throw new ProtocolException(
                'Invalid RuleReplay protocol value tag.',
            );
        }
        [$type] = $payload;
        if ($type === 'number') {
            if (count($payload) !== 2 || $payload[1] !== '-0') {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol number tag.',
                );
            }

            return -0.0;
        }
        if ($type === 'bigint') {
            if (
                count($payload) !== 2 ||
                !is_string($payload[1])
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol BigInt tag.',
                );
            }

            return new BigInteger($payload[1]);
        }
        if ($type === 'date') {
            if (
                count($payload) !== 2 ||
                !is_string($payload[1])
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol date tag.',
                );
            }
            $date = \DateTimeImmutable::createFromFormat(
                '!Y-m-d\TH:i:s.v\Z',
                $payload[1],
                new \DateTimeZone('UTC'),
            );
            $errors = \DateTimeImmutable::getLastErrors();
            if (
                $date === false ||
                ($errors !== false &&
                    ($errors['warning_count'] > 0 ||
                        $errors['error_count'] > 0)) ||
                $date->format('Y-m-d\TH:i:s.v\Z') !== $payload[1]
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol date tag.',
                );
            }

            return $date;
        }
        if ($type === 'bytes') {
            if (
                count($payload) !== 2 ||
                !is_string($payload[1])
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol byte tag.',
                );
            }
            $bytes = base64_decode($payload[1], true);
            if (
                $bytes === false ||
                base64_encode($bytes) !== $payload[1]
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol byte tag.',
                );
            }

            return new Bytes($bytes);
        }
        if ($type === 'object') {
            if (
                count($payload) !== 2 ||
                !is_array($payload[1]) ||
                !array_is_list($payload[1])
            ) {
                throw new ProtocolException(
                    'Invalid RuleReplay protocol object tag.',
                );
            }
            $entries = [];
            $keys = [];
            foreach ($payload[1] as $entry) {
                if (
                    !is_array($entry) ||
                    count($entry) !== 2 ||
                    !is_string($entry[0]) ||
                    $entry[0] === '' ||
                    array_key_exists(
                        ':' . $entry[0],
                        $keys,
                    )
                ) {
                    throw new ProtocolException(
                        'Invalid RuleReplay protocol object entry.',
                    );
                }
                $keys[':' . $entry[0]] = true;
                $entries[] = [
                    $entry[0],
                    self::decodeValue(
                        $entry[1],
                        $depth + 1,
                    ),
                ];
            }

            return self::decodedRecord($entries);
        }

        throw new ProtocolException(
            "Unknown RuleReplay protocol value tag \"{$type}\".",
        );
    }

    private static function tag(
        string $type,
        mixed ...$payload,
    ): \stdClass {
        return (object) [
            self::TAG => [$type, ...$payload],
        ];
    }

    /**
     * @param list<array{0: string, 1: mixed}> $entries
     *
     * @return array<string, mixed>|Record
     */
    private static function decodedRecord(array $entries): array|Record
    {
        if ($entries === []) {
            return new Record();
        }
        $output = [];
        foreach ($entries as [$key, $value]) {
            if (!self::preservesArrayKey($key)) {
                return Record::fromEntries($entries);
            }
            $output[$key] = $value;
        }

        return $output;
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

    private static function assertDepth(int $depth): void
    {
        if ($depth > self::MAX_DEPTH) {
            throw new ProtocolException(
                'RuleReplay protocol values exceed the maximum depth.',
            );
        }
    }
}
