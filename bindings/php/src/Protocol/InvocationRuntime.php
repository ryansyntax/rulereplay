<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

final class InvocationRuntime implements EventChannel
{
    private int $nextEvent = 1;

    /**
     * @param resource $input
     * @param resource $output
     */
    public function __construct(
        private $input,
        private $output,
        private readonly string $requestId,
    ) {}

    public function emit(string $event, array $data): mixed
    {
        $eventId =
            'event:' .
            $this->requestId .
            ':' .
            $this->nextEvent;
        $this->nextEvent++;
        Wire::write($this->output, [
            ...Wire::envelope(),
            'type' => 'event',
            'id' => $eventId,
            'requestId' => $this->requestId,
            'event' => $event,
            'data' => ValueCodec::encode($data),
        ]);

        $message = Wire::read($this->input);
        if ($message === null) {
            throw new ProtocolException(
                'RuleReplay worker event channel closed unexpectedly.',
            );
        }
        Wire::exact(
            $message,
            ($message->ok ?? null) === true
                ? [
                    'protocol',
                    'version',
                    'type',
                    'id',
                    'ok',
                    'result',
                ]
                : [
                    'protocol',
                    'version',
                    'type',
                    'id',
                    'ok',
                    'error',
                ],
            'event-result',
        );
        if (
            ($message->type ?? null) !== 'event-result' ||
            Wire::id(
                $message->id ?? null,
                'event-result.id',
            ) !== $eventId ||
            !is_bool($message->ok ?? null)
        ) {
            throw new ProtocolException(
                'RuleReplay worker received a mismatched event result.',
            );
        }
        if ($message->ok) {
            if (!property_exists($message, 'result')) {
                throw new ProtocolException(
                    'RuleReplay worker event result is missing its value.',
                );
            }

            return ValueCodec::decode($message->result);
        }
        if (
            !isset($message->error) ||
            !$message->error instanceof \stdClass
        ) {
            throw new ProtocolException(
                'RuleReplay worker event failure is malformed.',
            );
        }
        Wire::exact(
            $message->error,
            ['name', 'message', 'stack', 'code', 'data'],
            'event-result.error',
        );

        throw new RemoteEventException(
            Wire::text(
                $message->error->name ?? null,
                'event-result.error.name',
            ),
            Wire::text(
                $message->error->message ?? null,
                'event-result.error.message',
            ),
        );
    }
}
