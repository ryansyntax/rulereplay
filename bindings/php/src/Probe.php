<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Protocol\EventChannel;

final readonly class Probe
{
    public function __construct(private EventChannel $channel) {}

    /**
     * @param array<string, mixed> $data
     */
    public function hit(string $name, array $data = []): void
    {
        if (trim($name) === '') {
            throw new \InvalidArgumentException(
                'A RuleReplay probe requires a visible name.',
            );
        }
        $this->channel->emit('probe.hit', [
            'name' => $name,
            ...($data === [] ? [] : ['data' => $data]),
        ]);
    }
}
