<?php

declare(strict_types=1);

namespace App\Services;

final class UrlShortener
{
    /** @var array<string, string> */
    private array $links = [];

    public function reset(): void
    {
        $this->links = [];
    }

    public function create(
        string $slug,
        string $target,
    ): string {
        $normalized = self::normalizeSlug($slug);
        if (
            filter_var(
                $target,
                FILTER_VALIDATE_URL,
            ) === false
        ) {
            throw new \InvalidArgumentException(
                'A short link requires a valid target URL.',
            );
        }
        $this->links[$normalized] = $target;

        return $normalized;
    }

    public function resolve(string $slug): string
    {
        $normalized = self::normalizeSlug($slug);
        $target = $this->links[$normalized] ?? null;
        if ($target === null) {
            throw new \OutOfBoundsException(
                "Unknown short-link slug \"{$normalized}\".",
            );
        }

        return $target;
    }

    public static function normalizeSlug(
        string $slug,
    ): string {
        $normalized = strtolower(trim($slug));
        if (
            preg_match(
                '/^[a-z0-9]{1,12}$/D',
                $normalized,
            ) !== 1
        ) {
            throw new \InvalidArgumentException(
                'A slug must contain 1–12 ASCII letters or digits.',
            );
        }

        return $normalized;
    }
}
