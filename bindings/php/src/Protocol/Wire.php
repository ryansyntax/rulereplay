<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

final class Wire
{
    public const NAME = 'rulereplay-worker';
    public const VERSION = 1;
    public const MAX_MESSAGE_BYTES = 1_048_576;

    private function __construct() {}

    /**
     * @param resource $stream
     */
    public static function read($stream): ?\stdClass
    {
        $line = fgets($stream, self::MAX_MESSAGE_BYTES + 2);
        if ($line === false) {
            return null;
        }
        if (
            strlen($line) > self::MAX_MESSAGE_BYTES ||
            (!str_ends_with($line, "\n") && !feof($stream))
        ) {
            throw new ProtocolException(
                'RuleReplay worker protocol message exceeds one MiB.',
            );
        }
        $line = rtrim($line, "\r\n");
        if ($line === '') {
            throw new ProtocolException(
                'RuleReplay worker protocol received an empty message.',
            );
        }

        try {
            $message = json_decode(
                $line,
                false,
                72,
                JSON_THROW_ON_ERROR,
            );
        } catch (\JsonException $error) {
            throw new ProtocolException(
                'Invalid RuleReplay worker protocol JSON.',
                previous: $error,
            );
        }
        if (!$message instanceof \stdClass) {
            throw new ProtocolException(
                'RuleReplay worker protocol messages must be objects.',
            );
        }
        if (
            ($message->protocol ?? null) !== self::NAME ||
            ($message->version ?? null) !== self::VERSION
        ) {
            throw new ProtocolException(
                'Unsupported RuleReplay worker protocol version.',
            );
        }

        return $message;
    }

    /**
     * @param resource             $stream
     * @param array<string, mixed> $message
     */
    public static function write($stream, array $message): void
    {
        try {
            $line = json_encode(
                $message,
                JSON_THROW_ON_ERROR |
                    JSON_UNESCAPED_SLASHES |
                    JSON_UNESCAPED_UNICODE |
                    JSON_PRESERVE_ZERO_FRACTION,
                72,
            );
        } catch (\JsonException $error) {
            throw new ProtocolException(
                'Unable to encode RuleReplay worker protocol message.',
                previous: $error,
            );
        }
        if (strlen($line) > self::MAX_MESSAGE_BYTES) {
            throw new ProtocolException(
                'RuleReplay worker protocol message exceeds one MiB.',
            );
        }
        $remaining = $line . "\n";
        while ($remaining !== '') {
            $written = fwrite($stream, $remaining);
            if ($written === false || $written === 0) {
                throw new ProtocolException(
                    'Unable to write RuleReplay worker protocol message.',
                );
            }
            $remaining = substr($remaining, $written);
        }
        fflush($stream);
    }

    public static function id(mixed $value, string $path): string
    {
        if (
            !is_string($value) ||
            preg_match(
                '/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/D',
                $value,
            ) !== 1
        ) {
            throw new ProtocolException(
                "{$path} is not a valid protocol identifier.",
            );
        }

        return $value;
    }

    public static function text(
        mixed $value,
        string $path,
    ): string {
        if (!is_string($value) || trim($value) === '') {
            throw new ProtocolException(
                "{$path} must be a non-empty string.",
            );
        }

        return $value;
    }

    /**
     * @param list<string> $allowed
     */
    public static function exact(
        \stdClass $value,
        array $allowed,
        string $path,
    ): void {
        foreach (array_keys(get_object_vars($value)) as $key) {
            if (!in_array($key, $allowed, true)) {
                throw new ProtocolException(
                    "{$path} contains unexpected field \"{$key}\".",
                );
            }
        }
    }

    /**
     * @return array<string, mixed>
     */
    public static function error(\Throwable $error): array
    {
        $name = (new \ReflectionClass($error))
            ->getShortName();
        $message = $error->getMessage();
        if (strlen($message) > 8_192) {
            $message = substr($message, 0, 8_192) . '…';
        }
        $stack = $error->getTraceAsString();
        if (strlen($stack) > 64_000) {
            $stack = substr($stack, 0, 64_000) . '…';
        }

        return [
            'name' => $name,
            'message' => $message === ''
                ? 'PHP worker invocation failed.'
                : $message,
            ...($stack === '' ? [] : ['stack' => $stack]),
        ];
    }

    /**
     * @return array{protocol: string, version: int}
     */
    public static function envelope(): array
    {
        return [
            'protocol' => self::NAME,
            'version' => self::VERSION,
        ];
    }
}
