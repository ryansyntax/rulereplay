<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

use RuleReplay\Context\RunContext;
use RuleReplay\Project;
use RuleReplay\Record;

final class Worker
{
    private bool $shutdown = false;

    /**
     * @param resource $input
     * @param resource $output
     * @param resource $error
     */
    public function __construct(
        private readonly Project $project,
        private $input = STDIN,
        private $output = STDOUT,
        private $error = STDERR,
    ) {}

    public function run(): int
    {
        while (!$this->shutdown) {
            try {
                $message = Wire::read($this->input);
            } catch (\Throwable $error) {
                $this->diagnostic($error);

                return 2;
            }
            if ($message === null) {
                return 0;
            }

            $id = null;

            try {
                $id = Wire::id(
                    $message->id ?? null,
                    'request.id',
                );
                Wire::exact(
                    $message,
                    [
                        'protocol',
                        'version',
                        'type',
                        'id',
                        'method',
                        'params',
                    ],
                    'request',
                );
                if (($message->type ?? null) !== 'request') {
                    throw new ProtocolException(
                        'RuleReplay PHP workers accept request messages only.',
                    );
                }
                $method = Wire::text(
                    $message->method ?? null,
                    'request.method',
                );
                if (!property_exists($message, 'params')) {
                    throw new ProtocolException(
                        'RuleReplay worker request params are required.',
                    );
                }
                $result = $this->handle(
                    $id,
                    $method,
                    $message->params,
                );
                Wire::write($this->output, [
                    ...Wire::envelope(),
                    'type' => 'response',
                    'id' => $id,
                    'ok' => true,
                    'result' => ValueCodec::encode($result),
                ]);
            } catch (\Throwable $error) {
                if ($id === null) {
                    $this->diagnostic($error);

                    return 2;
                }

                try {
                    Wire::write($this->output, [
                        ...Wire::envelope(),
                        'type' => 'response',
                        'id' => $id,
                        'ok' => false,
                        'error' => Wire::error($error),
                    ]);
                } catch (\Throwable $writeError) {
                    $this->diagnostic($writeError);

                    return 2;
                }
            }
        }

        return 0;
    }

    private function handle(
        string $requestId,
        string $method,
        mixed $encodedParams,
    ): mixed {
        return match ($method) {
            'handshake' => [
                'protocol' => Wire::NAME,
                'version' => Wire::VERSION,
                'runtime' => [
                    'language' => 'php',
                    'version' => PHP_VERSION,
                ],
                'capabilities' => [
                    'manifest',
                    'invoke',
                    'probe.hit',
                    'race.checkpoint',
                    'shutdown',
                ],
            ],
            'manifest' => $this->project->manifest(),
            'ping' => ['ready' => true],
            'invoke' => $this->invoke(
                $requestId,
                $encodedParams,
            ),
            'shutdown' => $this->stop(),
            default => throw new ProtocolException(
                "Unknown RuleReplay worker method \"{$method}\".",
            ),
        };
    }

    /**
     * @return array{stopped: true}
     */
    private function stop(): array
    {
        $this->shutdown = true;

        return ['stopped' => true];
    }

    private function invoke(
        string $requestId,
        mixed $encodedParams,
    ): mixed {
        $params = self::record(
            ValueCodec::decode($encodedParams),
            'RuleReplay worker invoke params',
        );
        self::exactArray(
            $params,
            ['lawId', 'callback', 'payload', 'context'],
            'invoke params',
        );
        $lawId = Wire::text(
            $params['lawId'] ?? null,
            'invoke.lawId',
        );
        $callback = Wire::text(
            $params['callback'] ?? null,
            'invoke.callback',
        );
        $payload = self::record(
            $params['payload'] ?? null,
            'RuleReplay worker invoke payload',
        );
        $metadata = self::record(
            $params['context'] ?? null,
            'RuleReplay worker invoke context',
        );
        self::exactArray(
            $metadata,
            [
                'lawId',
                'tier',
                'seed',
                'run',
                'path',
                'contender',
            ],
            'invoke context',
        );
        if (($metadata['lawId'] ?? null) !== $lawId) {
            throw new ProtocolException(
                'RuleReplay worker invocation law ids do not match.',
            );
        }
        $tier = Wire::text(
            $metadata['tier'] ?? null,
            'invoke.context.tier',
        );
        $seed = self::integer(
            $metadata['seed'] ?? null,
            'invoke.context.seed',
        );
        $run = self::integer(
            $metadata['run'] ?? null,
            'invoke.context.run',
            0,
        );
        $path = $metadata['path'] ?? null;
        if ($path !== null && !is_string($path)) {
            throw new ProtocolException(
                'invoke.context.path must be a string.',
            );
        }
        $contender = $metadata['contender'] ?? null;
        if (
            $contender !== null &&
            (!is_int($contender) || $contender < 0)
        ) {
            throw new ProtocolException(
                'invoke.context.contender must be non-negative.',
            );
        }
        $runtime = new InvocationRuntime(
            $this->input,
            $this->output,
            $requestId,
        );
        $context = new RunContext(
            lawId: $lawId,
            tier: $tier,
            seed: $seed,
            run: $run,
            channel: $runtime,
            path: $path,
            contender: $contender,
        );

        ob_start();

        try {
            $result = $this->project->invoke(
                $lawId,
                $callback,
                $payload,
                $context,
            );
            $noise = ob_get_clean();
        } catch (\Throwable $error) {
            ob_end_clean();

            throw $error;
        }
        if ($noise !== '') {
            throw new ProtocolException(
                'RuleReplay PHP callbacks must not write to stdout.',
            );
        }

        return $result;
    }

    /**
     * @param array<string, mixed> $value
     * @param list<string>         $allowed
     */
    private static function exactArray(
        array $value,
        array $allowed,
        string $path,
    ): void {
        foreach (array_keys($value) as $key) {
            if (!in_array($key, $allowed, true)) {
                throw new ProtocolException(
                    "{$path} contains an unexpected field.",
                );
            }
        }
    }

    /**
     * @return array<string, mixed>
     */
    private static function record(
        mixed $value,
        string $path,
    ): array {
        if ($value instanceof Record) {
            return $value->toArray();
        }
        if (!is_array($value) || array_is_list($value)) {
            throw new ProtocolException(
                "{$path} must be a record.",
            );
        }
        $record = [];
        foreach ($value as $key => $item) {
            if (!is_string($key) || $key === '') {
                throw new ProtocolException(
                    "{$path} contains an invalid field.",
                );
            }
            $record[$key] = $item;
        }

        return $record;
    }

    private static function integer(
        mixed $value,
        string $path,
        ?int $minimum = null,
    ): int {
        if (
            !is_int($value) ||
            ($minimum !== null && $value < $minimum)
        ) {
            throw new ProtocolException(
                "{$path} must be an integer.",
            );
        }

        return $value;
    }

    private function diagnostic(\Throwable $error): void
    {
        $message =
            'RuleReplay PHP worker protocol failure: ' .
            $error->getMessage() .
            PHP_EOL;
        fwrite($this->error, $message);
        fflush($this->error);
    }
}
