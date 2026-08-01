<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\InvariantContext;
use RuleReplay\Context\RunContext;

final class Invariant extends Law
{
    private \Closure $run;
    private \Closure $must;
    private ?\Closure $observe;

    /**
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    public function __construct(
        string $id,
        GeneratorDefinition $given,
        callable $run,
        callable $must,
        ?callable $observe = null,
        ?string $description = null,
        array $tags = [],
        array $covers = [],
        array $tiers = [],
        mixed $behaviorFingerprint = null,
    ) {
        parent::__construct(
            $id,
            $given,
            $description,
            $tags,
            $covers,
            $tiers,
            $behaviorFingerprint,
        );
        $this->run = self::closure($run);
        $this->must = self::closure($must);
        $this->observe =
            $observe === null ? null : self::closure($observe);
    }

    public function manifest(): array
    {
        return [
            ...$this->commonManifest('invariant'),
            'callbacks' => [
                'run' => 'run',
                ...($this->observe === null
                    ? []
                    : ['observe' => 'observe']),
                'must' => 'must',
            ],
        ];
    }

    public function invoke(
        string $callback,
        array $payload,
        RunContext $context,
    ): mixed {
        return match ($callback) {
            'run' => ($this->run)(
                self::field($payload, 'world'),
                $context,
            ),
            'observe' => $this->observe === null
                ? throw new \LogicException(
                    "Invariant \"{$this->id}\" has no observer.",
                )
                : ($this->observe)(
                    self::field($payload, 'result'),
                    $context,
                ),
            'must' => ($this->must)(
                new InvariantContext(
                    self::field($payload, 'world'),
                    self::field($payload, 'result'),
                    self::field($payload, 'observation'),
                    $context,
                ),
            ),
            default => throw new \InvalidArgumentException(
                "Unknown callback \"{$callback}\" for invariant \"{$this->id}\".",
            ),
        };
    }
}
