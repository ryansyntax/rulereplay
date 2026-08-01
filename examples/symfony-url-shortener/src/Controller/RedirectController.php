<?php

declare(strict_types=1);

namespace App\Controller;

use App\Services\UrlShortener;
use Symfony\Component\HttpFoundation\RedirectResponse;

final class RedirectController
{
    public function __invoke(
        string $slug,
        UrlShortener $links,
    ): RedirectResponse {
        return new RedirectResponse(
            $links->resolve($slug),
        );
    }
}
