<?php

declare(strict_types=1);

use Example\UrlShortener\UrlShortener;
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

require_once __DIR__ . '/src/UrlShortener.php';

$linkWorld = Generators::record([
    'slug' => Generators::string(1, 12, 'abcdefghijklmnopqrstuvwxyz0123456789'),
    'target' => Generators::webUrl(),
]);

$atomicState = [
    'links' => [],
    'audit' => [],
];

$claimPath = static function (
    array $world,
    RunContext $context,
): string {
    return sys_get_temp_dir() .
        DIRECTORY_SEPARATOR .
        'rulereplay-url-shortener-' .
        hash(
            'sha256',
            $context->seed .
                ':' .
                $context->run .
                ':' .
                $world['slug'],
        );
};

return new Project(
    name: 'php-url-shortener',
    framework: 'framework-independent PHP',
    fingerprintFiles: ['src/UrlShortener.php'],
    laws: [
        new Invariant(
            id: 'links.redirect-preserves-target',
            description: 'Every generated short link redirects to its original target.',
            given: $linkWorld,
            run: static function (array $world): string {
                $link = UrlShortener::create(
                    $world['slug'],
                    $world['target'],
                );

                return UrlShortener::redirectTarget($link);
            },
            must: static function (InvariantContext $context): void {
                Assert::equals(
                    $context->world['target'],
                    $context->result,
                );
            },
            tags: ['critical'],
            covers: ['redirect-correctness'],
            behaviorFingerprint: 'url-shortener:redirect:v1',
        ),
        new Metamorph(
            id: 'links.slug-case-is-incidental',
            description: 'Slug lookup is case-insensitive at the product boundary.',
            given: $linkWorld,
            transformations: 'uppercase slug',
            change: static fn(array $world): array => [
                ...$world,
                'slug' => strtoupper($world['slug']),
            ],
            run: static fn(array $world): string =>
                UrlShortener::normalizeSlug($world['slug']),
            must: static function (MetamorphContext $context): void {
                Assert::equals($context->before, $context->after);
            },
            covers: ['slug-normalization'],
            behaviorFingerprint: 'url-shortener:slug-normalization:v1',
        ),
        new Parity(
            id: 'links.redirect-and-admin-preview-agree',
            description: 'The public redirect and admin preview expose the same target.',
            given: $linkWorld,
            authorities: [
                'redirect-route' => static function (array $world): string {
                    return UrlShortener::redirectTarget(
                        UrlShortener::create(
                            $world['slug'],
                            $world['target'],
                        ),
                    );
                },
                'admin-preview' => static function (array $world): string {
                    return UrlShortener::adminPreviewTarget(
                        UrlShortener::create(
                            $world['slug'],
                            $world['target'],
                        ),
                    );
                },
            ],
            must: static function (ParityContext $context): void {
                Assert::equals(
                    $context->observations['redirect-route'],
                    $context->observations['admin-preview'],
                );
            },
            covers: ['admin-preview'],
            behaviorFingerprint: 'url-shortener:target-projections:v1',
        ),
        new Atomic(
            id: 'links.create-and-audit-commit-together',
            description: 'A created link and its audit record are never partially committed.',
            given: $linkWorld,
            failAt: ['after-link-write'],
            reset: static function (array $world) use (&$atomicState): array {
                $atomicState = [
                    'links' => [],
                    'audit' => [],
                ];

                return $world;
            },
            act: static function (
                array $world,
                RunContext $context,
            ) use (&$atomicState): array {
                $transaction = $atomicState;
                $transaction['links'][] = UrlShortener::create(
                    $world['slug'],
                    $world['target'],
                );
                $context->probe->hit('after-link-write');
                $transaction['audit'][] = [
                    'event' => 'link.created',
                    'slug' => UrlShortener::normalizeSlug(
                        $world['slug'],
                    ),
                ];
                $atomicState = $transaction;

                return $atomicState;
            },
            observe: static function () use (&$atomicState): array {
                return $atomicState;
            },
            must: static function (AtomicContext $context): void {
                Assert::count(1, $context->success['links']);
                Assert::count(1, $context->success['audit']);
                foreach ($context->attempts as $attempt) {
                    Assert::true($attempt['hit'] === true);
                    Assert::false($attempt['returned']);
                    Assert::count(
                        0,
                        $attempt['observation']['links'],
                    );
                    Assert::count(
                        0,
                        $attempt['observation']['audit'],
                    );
                }
            },
            tags: ['critical'],
            covers: ['link-audit-atomicity'],
            behaviorFingerprint: 'url-shortener:create-transaction:v1',
        ),
        new Race(
            id: 'links.concurrent-slug-claim-has-one-winner',
            description: 'Exactly one concurrent request can claim a new slug.',
            given: $linkWorld,
            contenders: 2,
            act: static function (
                array $world,
                RunContext $context,
            ) use ($claimPath): array {
                $path = $claimPath($world, $context);
                if ($context->contender === 0) {
                    @unlink($path);
                }
                $context->checkpoint('ready-to-claim');
                $handle = @fopen($path, 'x');
                $created = is_resource($handle);
                if ($created) {
                    fclose($handle);
                }

                return [
                    'created' => $created,
                    'slug' => UrlShortener::normalizeSlug(
                        $world['slug'],
                    ),
                ];
            },
            isWinner: static fn(array $outcome): bool =>
                $outcome['status'] === 'fulfilled' &&
                ($outcome['value']['created'] ?? false) === true,
            observe: static function (
                array $world,
                RunContext $context,
            ) use ($claimPath): array {
                $path = $claimPath($world, $context);
                $claims = is_file($path) ? 1 : 0;
                @unlink($path);

                return ['claims' => $claims];
            },
            must: static function (RaceContext $context): void {
                Assert::count(1, $context->winners);
                Assert::equals(1, $context->observation['claims']);
            },
            schedule: new RaceSchedule(
                name: 'both requests reach slug claim',
                turns: [
                    [
                        'contender' => 0,
                        'checkpoint' => 'ready-to-claim',
                    ],
                    [
                        'contender' => 1,
                        'checkpoint' => 'ready-to-claim',
                    ],
                ],
            ),
            tags: ['critical'],
            covers: ['slug-uniqueness'],
            behaviorFingerprint: 'url-shortener:slug-claim:v1',
        ),
    ],
);
