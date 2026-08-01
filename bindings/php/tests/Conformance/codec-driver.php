<?php

declare(strict_types=1);

use RuleReplay\BigInteger;
use RuleReplay\Bytes;
use RuleReplay\Project;
use RuleReplay\Protocol\ValueCodec;
use RuleReplay\Protocol\Worker;
use RuleReplay\Record;

$sdkRoot = dirname(__DIR__, 2);
spl_autoload_register(
    static function (string $class) use ($sdkRoot): void {
        $prefix = 'RuleReplay\\';
        if (!str_starts_with($class, $prefix)) {
            return;
        }
        $relative = str_replace(
            '\\',
            DIRECTORY_SEPARATOR,
            substr($class, strlen($prefix)),
        );
        $path = $sdkRoot .
            DIRECTORY_SEPARATOR .
            'src' .
            DIRECTORY_SEPARATOR .
            $relative .
            '.php';
        if (is_file($path)) {
            require_once $path;
        }
    },
);

/**
 * @return array<string, mixed>
 */
function conformanceObject(mixed $value, string $label): array
{
    if (!$value instanceof stdClass) {
        throw new InvalidArgumentException(
            "{$label} must be an object.",
        );
    }

    return get_object_vars($value);
}

function conformanceText(mixed $value, string $label): string
{
    if (!is_string($value)) {
        throw new InvalidArgumentException(
            "{$label} must be text.",
        );
    }

    return $value;
}

function conformanceSpec(mixed $value): mixed
{
    $spec = conformanceObject($value, 'Native value spec');
    $type = conformanceText(
        $spec['type'] ?? null,
        'Native value spec type',
    );

    return match ($type) {
        'null' => null,
        'boolean' => (bool) ($spec['value'] ?? false),
        'string' => conformanceText(
            $spec['value'] ?? null,
            'String spec value',
        ),
        'integer' => conformanceInteger(
            $spec['value'] ?? null,
        ),
        'number' => conformanceNumber(
            $spec['value'] ?? null,
        ),
        'negative-zero' => -0.0,
        'bigint' => new BigInteger(
            conformanceText(
                $spec['value'] ?? null,
                'BigInteger spec value',
            ),
        ),
        'date' => new DateTimeImmutable(
            conformanceText(
                $spec['value'] ?? null,
                'Date spec value',
            ),
        ),
        'bytes' => new Bytes(
            conformanceBytes($spec['value'] ?? null),
        ),
        'list' => conformanceList($spec['items'] ?? null),
        'record' => Record::fromEntries(
            conformanceEntries($spec['entries'] ?? null),
        ),
        default => throw new InvalidArgumentException(
            "Unknown native value spec type \"{$type}\".",
        ),
    };
}

function conformanceInteger(mixed $value): int
{
    if (!is_int($value)) {
        throw new InvalidArgumentException(
            'Integer spec value must be an integer.',
        );
    }

    return $value;
}

function conformanceNumber(mixed $value): float
{
    if (!is_int($value) && !is_float($value)) {
        throw new InvalidArgumentException(
            'Number spec value must be numeric.',
        );
    }

    return (float) $value;
}

function conformanceBytes(mixed $value): string
{
    $encoded = conformanceText(
        $value,
        'Bytes spec value',
    );
    $decoded = base64_decode($encoded, true);
    if (
        $decoded === false ||
        base64_encode($decoded) !== $encoded
    ) {
        throw new InvalidArgumentException(
            'Bytes spec value must be canonical base64.',
        );
    }

    return $decoded;
}

/**
 * @return list<mixed>
 */
function conformanceList(mixed $value): array
{
    if (!is_array($value) || !array_is_list($value)) {
        throw new InvalidArgumentException(
            'List spec items must be a list.',
        );
    }

    return array_map(
        static fn(mixed $item): mixed =>
            conformanceSpec($item),
        $value,
    );
}

/**
 * @return list<array{0: string, 1: mixed}>
 */
function conformanceEntries(mixed $value): array
{
    if (!is_array($value) || !array_is_list($value)) {
        throw new InvalidArgumentException(
            'Record spec entries must be a list.',
        );
    }
    $output = [];
    $keys = [];
    foreach ($value as $entry) {
        if (
            !is_array($entry) ||
            count($entry) !== 2 ||
            !is_string($entry[0]) ||
            $entry[0] === '' ||
            array_key_exists(':' . $entry[0], $keys)
        ) {
            throw new InvalidArgumentException(
                'Record spec entries require unique visible keys.',
            );
        }
        $keys[':' . $entry[0]] = true;
        $output[] = [
            $entry[0],
            conformanceSpec($entry[1]),
        ];
    }

    return $output;
}

/**
 * @return array{accepted: bool, exitCode: int}
 */
function conformanceWorkerRequest(string $line): array
{
    $input = fopen('php://temp', 'w+b');
    $output = fopen('php://temp', 'w+b');
    $error = fopen('php://temp', 'w+b');
    if (
        $input === false ||
        $output === false ||
        $error === false
    ) {
        throw new RuntimeException(
            'Unable to create conformance streams.',
        );
    }
    fwrite($input, $line . "\n");
    rewind($input);
    $worker = new Worker(
        new Project('protocol-conformance', []),
        $input,
        $output,
        $error,
    );
    $exitCode = $worker->run();
    rewind($output);
    $rendered = stream_get_contents($output);
    $accepted = false;
    if ($rendered !== false && trim($rendered) !== '') {
        $response = json_decode(
            trim($rendered),
            false,
            72,
            JSON_THROW_ON_ERROR,
        );
        $accepted =
            $response instanceof stdClass &&
            ($response->ok ?? null) === true;
    }
    fclose($input);
    fclose($output);
    fclose($error);

    return [
        'accepted' => $accepted,
        'exitCode' => $exitCode,
    ];
}

/**
 * @param array<string, mixed> $payload
 */
function conformanceRespond(array $payload): void
{
    fwrite(
        STDOUT,
        json_encode(
            $payload,
            JSON_THROW_ON_ERROR |
                JSON_UNESCAPED_SLASHES |
                JSON_UNESCAPED_UNICODE |
                JSON_PRESERVE_ZERO_FRACTION,
            76,
        ) . "\n",
    );
}

while (($line = fgets(STDIN)) !== false) {
    $id = 'unknown';

    try {
        $request = json_decode(
            $line,
            false,
            76,
            JSON_THROW_ON_ERROR,
        );
        $fields = conformanceObject(
            $request,
            'Driver request',
        );
        $id = conformanceText(
            $fields['id'] ?? null,
            'Driver request id',
        );
        $operation = conformanceText(
            $fields['operation'] ?? null,
            'Driver operation',
        );
        if ($operation === 'codec.transcode-raw') {
            $decoded = ValueCodec::fromJson(
                conformanceText(
                    $fields['wireJson'] ?? null,
                    'Raw wire value',
                ),
            );
            conformanceRespond([
                'id' => $id,
                'ok' => true,
                'wireJson' => ValueCodec::toJson($decoded),
            ]);
        } elseif ($operation === 'codec.transcode') {
            conformanceRespond([
                'id' => $id,
                'ok' => true,
                'wire' => ValueCodec::encode(
                    ValueCodec::decode(
                        $fields['value'] ?? null,
                    ),
                ),
            ]);
        } elseif ($operation === 'codec.encode-spec') {
            conformanceRespond([
                'id' => $id,
                'ok' => true,
                'wire' => ValueCodec::encode(
                    conformanceSpec(
                        $fields['spec'] ?? null,
                    ),
                ),
            ]);
        } elseif ($operation === 'worker.request') {
            conformanceRespond([
                'id' => $id,
                'ok' => true,
                ...conformanceWorkerRequest(
                    conformanceText(
                        $fields['line'] ?? null,
                        'Worker request line',
                    ),
                ),
            ]);
        } else {
            throw new InvalidArgumentException(
                "Unknown driver operation \"{$operation}\".",
            );
        }
    } catch (Throwable $error) {
        conformanceRespond([
            'id' => $id,
            'ok' => false,
            'error' => $error->getMessage(),
        ]);
    }
}
