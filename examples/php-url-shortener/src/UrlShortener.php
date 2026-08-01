<?php

declare(strict_types=1);

namespace Example\UrlShortener;

final class UrlShortener
{
    public static function normalizeSlug(string $slug): string
    {
        return strtolower(trim($slug));
    }

    /**
     * @return array{slug: string, target: string}
     */
    public static function create(
        string $slug,
        string $target,
    ): array {
        return [
            'slug' => self::normalizeSlug($slug),
            'target' => $target,
        ];
    }

    /**
     * @param array{slug: string, target: string} $link
     */
    public static function redirectTarget(array $link): string
    {
        return $link['target'];
    }

    /**
     * @param array{slug: string, target: string} $link
     */
    public static function adminPreviewTarget(array $link): string
    {
        return $link['target'];
    }
}
