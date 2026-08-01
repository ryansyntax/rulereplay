<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\ParityContext;
use RuleReplay\Context\RunContext;

final class Parity extends Law
{
    /** @var array<string, \Closure> */
    private array $authorities;
    private \Closure $must;
    private ?\Closure $observe;

    /**
     * @param array<string, callable>                            $authorities
     * @param list<string>                                       $tags
     * @param list<string>                                       $covers
     * @param array<string, array{runs?: int, promote?: string}> $tiers
     */
    public function __construct(
        string $id,
        GeneratorDefinition $given,
        array $authorities,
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
        if (count($authorities) < 2) {
            throw new \InvalidArgumentException(
                'A RuleReplay parity law requires at least two authorities.',
            );
        }
        $this->authorities = [];
        foreach ($authorities as $name => $authority) {
            if (!self::isAuthority($name, $authority)) {
                throw new \InvalidArgumentException(
                    'RuleReplay parity authorities require visible names and callables.',
                );
            }
            $this->authorities[$name] =
                self::closure($authority);
        }
        $this->must = self::closure($must);
        $this->observe =
            $observe === null ? null : self::closure($observe);
    }

    public function manifest(): array
    {
        return [
            ...$this->commonManifest('parity'),
            'authorities' => array_combine(
                array_keys($this->authorities),
                array_map(
                    static fn(string $name): string =>
                        "authority:{$name}",
                    array_keys($this->authorities),
                ),
            ),
            'callbacks' => [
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
        if (str_starts_with($callback, 'authority:')) {
            $name = substr($callback, strlen('authority:'));
            $authority = $this->authorities[$name] ?? null;
            if ($authority === null) {
                throw new \InvalidArgumentException(
                    "Unknown authority \"{$name}\" for parity law \"{$this->id}\".",
                );
            }

            return $authority(
                self::field($payload, 'world'),
                $context,
            );
        }

        return match ($callback) {
            'observe' => $this->observe === null
                ? throw new \LogicException(
                    "Parity law \"{$this->id}\" has no observer.",
                )
                : ($this->observe)(
                    self::field($payload, 'result'),
                    $context,
                ),
            'must' => ($this->must)(
                new ParityContext(
                    self::field($payload, 'world'),
                    self::recordField($payload, 'results'),
                    self::recordField(
                        $payload,
                        'observations',
                    ),
                    $context,
                ),
            ),
            default => throw new \InvalidArgumentException(
                "Unknown callback \"{$callback}\" for parity law \"{$this->id}\".",
            ),
        };
    }

    private static function isAuthority(
        mixed $name,
        mixed $authority,
    ): bool {
        return is_string($name) &&
            trim($name) !== '' &&
            is_callable($authority);
    }
}
