<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\MetamorphContext;
use RuleReplay\Context\RunContext;

final class Metamorph extends Law
{
    private \Closure $change;
    private \Closure $run;
    private \Closure $must;
    private ?\Closure $observe;

    /**
     * @param string|list<string>                                $transformations
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    public function __construct(
        string $id,
        GeneratorDefinition $given,
        string|array $transformations,
        callable $change,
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
        $names = is_string($transformations)
            ? [$transformations]
            : $transformations;
        if ($names === []) {
            throw new \InvalidArgumentException(
                'A RuleReplay metamorph requires visible transformation names.',
            );
        }
        foreach ($names as $name) {
            if (!self::isTransformationName($name)) {
                throw new \InvalidArgumentException(
                    'A RuleReplay metamorph requires visible transformation names.',
                );
            }
        }
        $this->transformations = $names;
        $this->change = self::closure($change);
        $this->run = self::closure($run);
        $this->must = self::closure($must);
        $this->observe =
            $observe === null ? null : self::closure($observe);
    }

    /** @var list<string> */
    private array $transformations;

    public function manifest(): array
    {
        return [
            ...$this->commonManifest('metamorph'),
            'transformations' => $this->transformations,
            'callbacks' => [
                'change' => 'change',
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
            'change' => ($this->change)(
                self::field($payload, 'world'),
                $context,
            ),
            'run' => ($this->run)(
                self::field($payload, 'world'),
                $context,
            ),
            'observe' => $this->observe === null
                ? throw new \LogicException(
                    "Metamorph \"{$this->id}\" has no observer.",
                )
                : ($this->observe)(
                    self::field($payload, 'result'),
                    $context,
                ),
            'must' => ($this->must)(
                new MetamorphContext(
                    self::field($payload, 'world'),
                    self::field($payload, 'changedWorld'),
                    self::field($payload, 'beforeResult'),
                    self::field($payload, 'afterResult'),
                    self::field($payload, 'before'),
                    self::field($payload, 'after'),
                    self::stringListField(
                        $payload,
                        'transformations',
                    ),
                    $context,
                ),
            ),
            default => throw new \InvalidArgumentException(
                "Unknown callback \"{$callback}\" for metamorph \"{$this->id}\".",
            ),
        };
    }

    private static function isTransformationName(
        mixed $value,
    ): bool {
        return is_string($value) &&
            trim($value) !== '';
    }
}
