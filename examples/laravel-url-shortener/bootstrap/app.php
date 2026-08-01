<?php

declare(strict_types=1);

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(
    basePath: dirname(__DIR__),
)
    ->withRouting(
        using: static function (): void {
            require dirname(__DIR__) . '/routes/web.php';
        },
    )
    ->withMiddleware(
        static function (Middleware $middleware): void {
            // This reference app has no global middleware.
        },
    )
    ->withExceptions(
        static function (Exceptions $exceptions): void {
            // Framework defaults are sufficient for the example.
        },
    )
    ->create();
