<?php

declare(strict_types=1);

use App\Services\UrlShortener;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;
use Illuminate\Http\Request;
use Illuminate\Routing\Router;
use RuleReplay\Assert;
use RuleReplay\Context\InvariantContext;
use RuleReplay\Context\ParityContext;
use RuleReplay\Generators;
use RuleReplay\Invariant;
use RuleReplay\Parity;
use RuleReplay\Project;

require __DIR__ . '/vendor/autoload.php';

$app = require __DIR__ . '/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

/** @var UrlShortener $links */
$links = $app->make(UrlShortener::class);
/** @var Router $router */
$router = $app->make(Router::class);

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
) use ($links, $router): array {
    $links->reset();
    $links->create(
        $world['slug'],
        $world['target'],
    );
    $response = $router->dispatch(
        Request::create(
            '/r/' . $world['slug'],
            'GET',
        ),
    );
    $location = $response->headers->get('Location');
    if ($location === null) {
        throw new RuntimeException(
            'Laravel redirect response omitted Location.',
        );
    }

    return [
        'status' => $response->getStatusCode(),
        'location' => $location,
    ];
};

return new Project(
    name: 'laravel-url-shortener',
    framework: 'Laravel ' . Application::VERSION,
    fingerprintFiles: [
        'app/Services/UrlShortener.php',
        'app/Http/Controllers/RedirectController.php',
        'routes/web.php',
    ],
    laws: [
        new Invariant(
            id: 'laravel.redirect-preserves-target',
            description: 'The Laravel route redirects each generated slug to its stored target.',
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
            tags: ['critical', 'laravel'],
            covers: ['redirect-correctness'],
            behaviorFingerprint: 'laravel:redirect:v1',
        ),
        new Parity(
            id: 'laravel.route-and-service-agree',
            description: 'Laravel routing and the container-resolved domain service expose the same target.',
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
            tags: ['critical', 'laravel'],
            covers: ['route-service-parity'],
            behaviorFingerprint: 'laravel:route-service:v1',
        ),
    ],
);
