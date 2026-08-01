<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\RaceContext;
use RuleReplay\Context\RunContext;

final class Race extends Law
{
    private \Closure $act;
    private \Closure $observe;
    private \Closure $must;
    private ?\Closure $isWinner;

    /**
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    public function __construct(
        string $id,
        GeneratorDefinition $given,
        int $contenders,
        callable $act,
        callable $observe,
        callable $must,
        ?callable $isWinner = null,
        ?RaceSchedule $schedule = null,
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
        if ($contenders < 2) {
            throw new \InvalidArgumentException(
                'A RuleReplay race law requires at least two contenders.',
            );
        }
        $this->contenders = $contenders;
        $this->act = self::closure($act);
        $this->observe = self::closure($observe);
        $this->must = self::closure($must);
        $this->isWinner =
            $isWinner === null
                ? null
                : self::closure($isWinner);
        $this->schedule = $schedule;
    }

    private int $contenders;
    private ?RaceSchedule $schedule;

    public function manifest(): array
    {
        return [
            ...$this->commonManifest('race'),
            'contenders' => [
                'count' => $this->contenders,
                ...($this->isWinner === null
                    ? []
                    : ['isWinner' => 'winner']),
            ],
            ...($this->schedule === null
                ? []
                : ['schedule' => $this->schedule->manifest()]),
            'callbacks' => [
                'act' => 'act',
                'observe' => 'observe',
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
            'act' => ($this->act)(
                self::field($payload, 'world'),
                $context,
            ),
            'observe' => ($this->observe)(
                self::field($payload, 'world'),
                $context,
            ),
            'winner' => $this->isWinner === null
                ? throw new \LogicException(
                    "Race law \"{$this->id}\" uses the default winner.",
                )
                : ($this->isWinner)(
                    self::field($payload, 'outcome'),
                    $context,
                ),
            'must' => ($this->must)(
                new RaceContext(
                    self::field($payload, 'world'),
                    self::recordListField(
                        $payload,
                        'outcomes',
                    ),
                    self::recordListField(
                        $payload,
                        'winners',
                    ),
                    self::recordListField(
                        $payload,
                        'losers',
                    ),
                    self::field($payload, 'observation'),
                    self::nullableRecordField(
                        $payload,
                        'schedule',
                    ),
                    $context,
                ),
            ),
            default => throw new \InvalidArgumentException(
                "Unknown callback \"{$callback}\" for race law \"{$this->id}\".",
            ),
        };
    }
}
