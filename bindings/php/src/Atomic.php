<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\AtomicContext;
use RuleReplay\Context\RunContext;

final class Atomic extends Law
{
    private \Closure $act;
    private \Closure $observe;
    private \Closure $must;
    private ?\Closure $reset;

    /**
     * @param list<string>                                       $failAt
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    public function __construct(
        string $id,
        GeneratorDefinition $given,
        array $failAt,
        callable $act,
        callable $observe,
        callable $must,
        ?callable $reset = null,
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
        if (
            $failAt === [] ||
            count(array_unique($failAt)) !== count($failAt)
        ) {
            throw new \InvalidArgumentException(
                'A RuleReplay atomic law requires unique failpoints.',
            );
        }
        foreach ($failAt as $failpoint) {
            if (!self::isFailpoint($failpoint)) {
                throw new \InvalidArgumentException(
                    'RuleReplay atomic failpoints require visible names.',
                );
            }
        }
        $this->failAt = $failAt;
        $this->act = self::closure($act);
        $this->observe = self::closure($observe);
        $this->must = self::closure($must);
        $this->reset =
            $reset === null ? null : self::closure($reset);
    }

    /** @var list<string> */
    private array $failAt;

    public function manifest(): array
    {
        return [
            ...$this->commonManifest('atomic'),
            'failAt' => $this->failAt,
            'callbacks' => [
                'act' => 'act',
                'observe' => 'observe',
                ...($this->reset === null
                    ? []
                    : ['reset' => 'reset']),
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
            'reset' => $this->reset === null
                ? throw new \LogicException(
                    "Atomic law \"{$this->id}\" has no reset callback.",
                )
                : ($this->reset)(
                    self::field($payload, 'world'),
                    $context,
                ),
            'must' => ($this->must)(
                new AtomicContext(
                    self::field($payload, 'world'),
                    self::field($payload, 'initial'),
                    self::field($payload, 'success'),
                    self::field($payload, 'result'),
                    self::recordListField(
                        $payload,
                        'attempts',
                    ),
                    $context,
                ),
            ),
            default => throw new \InvalidArgumentException(
                "Unknown callback \"{$callback}\" for atomic law \"{$this->id}\".",
            ),
        };
    }

    private static function isFailpoint(
        mixed $value,
    ): bool {
        return is_string($value) &&
            trim($value) !== '';
    }
}
