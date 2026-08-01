<?php

declare(strict_types=1);

use App\Kernel;
use App\Services\UrlShortener;
use RuleReplay\Assert;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Context\ParityContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Parity;
use RuleReplay\Project;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Kernel as HttpKernel;

require __DIR__ . '/vendor/autoload.php';

$kernel = new Kernel('test', true);
$kernel->boot();

register_shutdown_function(
    static function () use ($kernel): void {
        $kernel->shutdown();
    },
);

$container = $kernel->getContainer();
$service = $container->get(UrlShortener::class);
if (!$service instanceof UrlShortener) {
    throw new RuntimeException(
        'Symfony did not resolve the URL shortener service.',
    );
}
$links = $service;

$worlds = Generators::record([
    'slug' => Generators::string(
        1,
        12,
        'abcdefghijklmnopqrstuvwxyz0123456789',
    ),
    'target' => Generators::webUrl(),
]);

$routeTarget = static function (
    array $world,
) use ($kernel, $links): array {
    $links->reset();
    $links->create(
        $world['slug'],
        $world['target'],
    );
    $request = Request::create(
        '/r/' . $world['slug'],
        'GET',
    );
    $response = $kernel->handle($request);
    $kernel->terminate($request, $response);
    $location = $response->headers->get('Location');
    if ($location === null) {
        throw new RuntimeException(
            'Symfony redirect response omitted Location.',
        );
    }

    return [
        'status' => $response->getStatusCode(),
        'location' => $location,
    ];
};

return new Project(
    name: 'symfony-url-shortener',
    framework: 'Symfony ' . HttpKernel::VERSION,
    fingerprintFiles: [
        'src/Services/UrlShortener.php',
        'src/Controller/RedirectController.php',
        'config/routes.yaml',
    ],
    laws: [
        new Invariant(
            id: 'symfony.redirect-preserves-target',
            description: 'The Symfony route redirects each generated slug to its stored target.',
            given: $worlds,
            run: $routeTarget,
            must: static function (
                InvariantContext $context,
            ): void {
                Assert::equals(
                    302,
                    $context->result['status'],
                );
                Assert::equals(
                    $context->world['target'],
                    $context->result['location'],
                );
            },
            tags: ['critical', 'symfony'],
            covers: ['redirect-correctness'],
            behaviorFingerprint: 'symfony:redirect:v1',
        ),
        new Parity(
            id: 'symfony.route-and-service-agree',
            description: 'Symfony routing and the container-resolved domain service expose the same target.',
            given: $worlds,
            authorities: [
                'http-route' => static function (
                    array $world,
                ) use ($routeTarget): string {
                    return $routeTarget($world)['location'];
                },
                'domain-service' => static function (
                    array $world,
                ) use ($links): string {
                    $links->reset();
                    $links->create(
                        $world['slug'],
                        $world['target'],
                    );

                    return $links->resolve(
                        strtoupper($world['slug']),
                    );
                },
            ],
            must: static function (
                ParityContext $context,
            ): void {
                Assert::equals(
                    $context->observations['http-route'],
                    $context->observations['domain-service'],
                );
            },
            tags: ['critical', 'symfony'],
            covers: ['route-service-parity'],
            behaviorFingerprint: 'symfony:route-service:v1',
        ),
    ],
);
