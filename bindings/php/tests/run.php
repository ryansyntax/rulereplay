<?php

declare(strict_types=1);

use RuleReplay\BigInteger;
use RuleReplay\Bytes;
use RuleReplay\Generators;
use RuleReplay\Project;
use RuleReplay\Protocol\ValueCodec;

require dirname(__DIR__) . '/autoload.php';

function check(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

/**
 * @param resource             $input
 * @param array<string, mixed> $message
 */
function sendMessage($input, array $message): void
{
    $line = json_encode(
        $message,
        JSON_THROW_ON_ERROR |
            JSON_UNESCAPED_SLASHES |
            JSON_UNESCAPED_UNICODE,
    );
    fwrite($input, $line . "\n");
    fflush($input);
}

/**
 * @param  resource             $output
 * @return array<string, mixed>
 */
function receiveMessage($output): array
{
    $line = fgets($output);
    if ($line === false) {
        throw new RuntimeException(
            'PHP worker closed before returning a message.',
        );
    }
    $message = json_decode(
        $line,
        true,
        72,
        JSON_THROW_ON_ERROR,
    );
    if (!is_array($message)) {
        throw new RuntimeException(
            'PHP worker returned a non-object message.',
        );
    }

    return $message;
}

function envelope(): array
{
    return [
        'protocol' => 'rulereplay-worker',
        'version' => 1,
    ];
}

$value = [
    'wide' => PHP_INT_MAX,
    'date' => new DateTimeImmutable(
        '2026-07-28T00:00:00.000Z',
    ),
    'bytes' => new Bytes("\x00\xFF"),
    'negativeZero' => -0.0,
    'reserved' => [
        '$ruleReplayProtocol' => ['ordinary'],
    ],
];
$revived = ValueCodec::fromJson(ValueCodec::toJson($value));
check(
    $revived['wide'] instanceof BigInteger &&
        (string) $revived['wide'] === (string) PHP_INT_MAX,
    'Wide PHP integers must round-trip as BigInteger.',
);
check(
    $revived['date'] instanceof DateTimeImmutable &&
        $revived['date']->format('Y-m-d\TH:i:s.v\Z') ===
            '2026-07-28T00:00:00.000Z',
    'Dates must round-trip through the portable codec.',
);
check(
    $revived['bytes'] instanceof Bytes &&
        $revived['bytes']->value() === "\x00\xFF",
    'Bytes must round-trip through the portable codec.',
);
check(
    json_encode($revived['negativeZero']) === '-0',
    'Negative zero must retain its sign.',
);
check(
    $revived['reserved']['$ruleReplayProtocol'] === ['ordinary'],
    'Reserved object keys must round-trip without tag collisions.',
);

$generator = Generators::record([
    'slug' => Generators::string(1, 12, 'abc123'),
    'target' => Generators::webUrl(),
]);
check(
    $generator->descriptor()['type'] === 'record',
    'PHP generator DSL must emit protocol descriptors.',
);
$emptyRecordGenerator = Generators::record([]);
check(
    ValueCodec::toJson(
        $emptyRecordGenerator->descriptor(),
    ) === '{"type":"record","fields":{}}',
    'Empty PHP record generators must remain JSON objects.',
);

$projectPath = __DIR__ . '/fixtures/project.php';
$project = Project::load($projectPath);
$manifest = $project->manifest();
check(
    count($manifest['laws']) === 5,
    'PHP fixture must expose all five RuleReplay law kinds.',
);
check(
    array_column($manifest['laws'], 'kind') === [
        'invariant',
        'metamorph',
        'parity',
        'atomic',
        'race',
    ],
    'PHP law manifests must retain their declared kinds.',
);
check(
    str_starts_with($manifest['fingerprint'], 'sha256:'),
    'PHP project manifests require a content fingerprint.',
);

$command = [
    PHP_BINARY,
    dirname(__DIR__) . '/bin/rulereplay-worker',
    '--project',
    $projectPath,
];
$process = proc_open(
    $command,
    [
        0 => ['pipe', 'r'],
        1 => ['pipe', 'w'],
        2 => ['pipe', 'w'],
    ],
    $pipes,
    dirname(__DIR__, 3),
    null,
    ['bypass_shell' => true],
);
if (!is_resource($process)) {
    throw new RuntimeException('Unable to start PHP worker.');
}
[$input, $output, $error] = $pipes;

sendMessage($input, [
    ...envelope(),
    'type' => 'request',
    'id' => 'request:1',
    'method' => 'handshake',
    'params' => (object) [],
]);
$handshake = receiveMessage($output);
check(
    $handshake['ok'] === true &&
        $handshake['result']['runtime']['language'] === 'php',
    'PHP worker handshake must advertise its runtime.',
);

sendMessage($input, [
    ...envelope(),
    'type' => 'request',
    'id' => 'request:2',
    'method' => 'invoke',
    'params' => ValueCodec::encode([
        'lawId' => 'php.invariant-doubles',
        'callback' => 'run',
        'payload' => ['world' => 7],
        'context' => [
            'lawId' => 'php.invariant-doubles',
            'tier' => 'pure',
            'seed' => 1,
            'run' => 0,
        ],
    ]),
]);
$invariant = receiveMessage($output);
check(
    $invariant['ok'] === true &&
        $invariant['result'] === 14,
    'PHP worker must invoke a registered law callback.',
);

sendMessage($input, [
    ...envelope(),
    'type' => 'request',
    'id' => 'request:3',
    'method' => 'invoke',
    'params' => ValueCodec::encode([
        'lawId' => 'php.atomic-probe',
        'callback' => 'act',
        'payload' => ['world' => ['value' => 11]],
        'context' => [
            'lawId' => 'php.atomic-probe',
            'tier' => 'pure',
            'seed' => 1,
            'run' => 0,
        ],
    ]),
]);
$event = receiveMessage($output);
check(
    $event['type'] === 'event' &&
        $event['event'] === 'probe.hit' &&
        $event['data']['name'] === 'after-write',
    'PHP probes must cross the duplex worker channel.',
);
sendMessage($input, [
    ...envelope(),
    'type' => 'event-result',
    'id' => $event['id'],
    'ok' => true,
    'result' => null,
]);
$atomic = receiveMessage($output);
check(
    $atomic['ok'] === true &&
        $atomic['result'] === 11,
    'PHP invocation must resume after a probe event.',
);

sendMessage($input, [
    ...envelope(),
    'type' => 'request',
    'id' => 'request:4',
    'method' => 'shutdown',
    'params' => (object) [],
]);
$shutdown = receiveMessage($output);
check(
    $shutdown['ok'] === true &&
        $shutdown['result']['stopped'] === true,
    'PHP worker must shut down explicitly.',
);

fclose($input);
fclose($output);
$stderr = stream_get_contents($error);
fclose($error);
$exit = proc_close($process);
check($exit === 0, "PHP worker exited with {$exit}: {$stderr}");
check($stderr === '', "PHP worker wrote diagnostics: {$stderr}");

fwrite(STDOUT, "RuleReplay PHP SDK: all tests passed.\n");
