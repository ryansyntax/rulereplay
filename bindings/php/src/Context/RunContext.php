<?php

declare(strict_types=1);

namespace RuleReplay\Context;

use RuleReplay\Probe;
use RuleReplay\Protocol\EventChannel;

final readonly class RunContext
{
    public Probe $probe;

    public function __construct(
        public string $lawId,
        public string $tier,
        public int $seed,
        public int $run,
        EventChannel $channel,
        public ?string $path = null,
        public ?int $contender = null,
    ) {
        $this->channel = $channel;
        $this->probe = new Probe($channel);
    }

    public function checkpoint(string $name): void
    {
        if ($this->contender === null) {
            throw new \LogicException(
                'RuleReplay checkpoints are available only inside race contenders.',
            );
        }
        if (trim($name) === '') {
            throw new \InvalidArgumentException(
                'A RuleReplay checkpoint requires a visible name.',
            );
        }

        $this->channel->emit('race.checkpoint', [
            'name' => $name,
            'contender' => $this->contender,
        ]);
    }

    private EventChannel $channel;
}
