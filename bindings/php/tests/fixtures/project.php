<?php

declare(strict_types=1);

use RuleReplay\Assert;
use RuleReplay\Atomic;
use RuleReplay\Context\AtomicContext;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Context\MetamorphContext;
use RuleReplay\Context\ParityContext;
use RuleReplay\Context\RaceContext;
use RuleReplay\Context\RunContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Metamorph;
use RuleReplay\Parity;
use RuleReplay\Project;
use RuleReplay\Race;
use RuleReplay\RaceSchedule;

return new Project(
    name: 'php-sdk-fixture',
    laws: [
        new Invariant(
            id: 'php.invariant-doubles',
            given: Generators::integer(0, 100),
            run: static fn(int $world): int => $world * 2,
            must: static function (InvariantContext $context): void {
                Assert::true($context->result % 2 === 0);
            },
            behaviorFingerprint: 'php.invariant-doubles:v1',
        ),
        new Metamorph(
            id: 'php.metamorph-order',
            given: Generators::array(
                Generators::integer(0, 100),
                0,
                8,
            ),
            transformations: 'reverse order',
            change: static function (
                array $world,
                RunContext $context,
            ): array {
                Assert::equals(73, $context->seed);

                return array_reverse($world);
            },
            run: static fn(array $world): int =>
                array_sum($world),
            must: static function (MetamorphContext $context): void {
                Assert::equals($context->before, $context->after);
            },
        ),
        new Parity(
            id: 'php.parity-sums',
            given: Generators::array(
                Generators::integer(0, 100),
                0,
                8,
            ),
            authorities: [
                'native-sum' => static fn(array $world): int =>
                    array_sum($world),
                'iterative-sum' => static function (array $world): int {
                    $sum = 0;
                    foreach ($world as $value) {
                        $sum += $value;
                    }

                    return $sum;
                },
            ],
            must: static function (ParityContext $context): void {
                Assert::equals(
                    $context->observations['native-sum'],
                    $context->observations['iterative-sum'],
                );
            },
        ),
        new Atomic(
            id: 'php.atomic-probe',
            given: Generators::record([
                'value' => Generators::integer(1, 100),
            ]),
            failAt: ['after-write'],
            act: static function (
                array $world,
                RunContext $context,
            ): int {
                $context->probe->hit('after-write', [
                    'value' => $world['value'],
                ]);

                return $world['value'];
            },
            observe: static fn(array $world): array => $world,
            reset: static fn(array $world): array => $world,
            must: static function (AtomicContext $context): void {
                Assert::count(1, $context->attempts);
            },
        ),
        new Race(
            id: 'php.race-one-winner',
            given: Generators::record([
                'value' => Generators::integer(1, 100),
            ]),
            contenders: 2,
            act: static function (
                array $world,
                RunContext $context,
            ): array {
                $context->checkpoint('ready');

                return [
                    'winner' => $context->contender === 0,
                    'value' => $world['value'],
                ];
            },
            isWinner: static fn(array $outcome): bool =>
                $outcome['status'] === 'fulfilled' &&
                ($outcome['value']['winner'] ?? false) === true,
            observe: static fn(array $world): array => $world,
            must: static function (RaceContext $context): void {
                Assert::count(1, $context->winners);
            },
            schedule: new RaceSchedule(
                name: 'fixture-order',
                turns: [
                    ['contender' => 0, 'checkpoint' => 'ready'],
                    ['contender' => 1, 'checkpoint' => 'ready'],
                ],
            ),
        ),
    ],
);
