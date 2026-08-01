<?php

declare(strict_types=1);

use PhpCsFixer\Config;
use PhpCsFixer\Finder;

$directories = [
    __DIR__ . '/src',
    __DIR__ . '/tests',
];
foreach ([
    dirname(__DIR__, 2) . '/examples/php-url-shortener',
    dirname(__DIR__, 2) . '/examples/laravel-url-shortener',
    dirname(__DIR__, 2) . '/examples/symfony-url-shortener',
] as $example) {
    if (is_dir($example)) {
        $directories[] = $example;
    }
}

$finder = Finder::create()
    ->files()
    ->in($directories)
    ->filter(
        static function (\SplFileInfo $file): bool {
            $path = str_replace(
                '\\',
                '/',
                $file->getRealPath(),
            );

            return !str_contains(
                $path,
                '/bootstrap/cache/',
            ) && !str_ends_with(
                $path,
                '/config/reference.php',
            );
        },
    )
    ->append([
        __DIR__ . '/autoload.php',
        __DIR__ . '/bin/rulereplay',
        __DIR__ . '/bin/rulereplay-worker',
    ]);

return (new Config())
    ->setCacheFile(
        dirname(__DIR__, 2) .
            '/.local/php-cs-fixer.cache',
    )
    ->setRiskyAllowed(true)
    ->setRules([
        '@PER-CS2.0' => true,
        'array_syntax' => ['syntax' => 'short'],
        'blank_line_after_opening_tag' => true,
        'blank_line_before_statement' => [
            'statements' => [
                'break',
                'continue',
                'declare',
                'return',
                'throw',
                'try',
            ],
        ],
        'declare_strict_types' => true,
        'fully_qualified_strict_types' => true,
        'method_argument_space' => [
            'after_heredoc' => true,
            'on_multiline' => 'ensure_fully_multiline',
        ],
        'no_extra_blank_lines' => true,
        'no_unused_imports' => true,
        'ordered_imports' => [
            'imports_order' => [
                'class',
                'function',
                'const',
            ],
            'sort_algorithm' => 'alpha',
        ],
        'phpdoc_align' => ['align' => 'vertical'],
        'phpdoc_order' => true,
        'single_quote' => true,
        'trailing_comma_in_multiline' => [
            'after_heredoc' => true,
            'elements' => [
                'arguments',
                'array_destructuring',
                'arrays',
                'match',
                'parameters',
            ],
        ],
    ])
    ->setFinder($finder);
