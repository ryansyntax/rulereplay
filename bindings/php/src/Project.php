<?php

declare(strict_types=1);

namespace RuleReplay;

use RuleReplay\Context\RunContext;

final class Project
{
    /** @var array<string, Law> */
    private array $laws = [];
    private ?string $source = null;

    /**
     * @param list<Law>    $laws
     * @param list<string> $fingerprintFiles
     */
    public function __construct(
        public readonly string $name,
        array $laws,
        public readonly ?string $framework = null,
        private readonly array $fingerprintFiles = [],
    ) {
        if (trim($name) === '') {
            throw new \InvalidArgumentException(
                'A RuleReplay PHP project requires a visible name.',
            );
        }
        foreach ($laws as $law) {
            $validatedLaw = self::law($law);
            if ($validatedLaw === null) {
                throw new \InvalidArgumentException(
                    'A RuleReplay PHP project accepts only law definitions.',
                );
            }
            if (isset($this->laws[$validatedLaw->id])) {
                throw new \InvalidArgumentException(
                    "Duplicate RuleReplay PHP law id \"{$validatedLaw->id}\".",
                );
            }
            $this->laws[$validatedLaw->id] =
                $validatedLaw;
        }
    }

    public static function load(string $path): self
    {
        $resolved = realpath($path);
        if ($resolved === false || !is_file($resolved)) {
            throw new \InvalidArgumentException(
                "RuleReplay PHP project not found: {$path}",
            );
        }

        ob_start();

        try {
            $definition = require $resolved;
            $noise = ob_get_clean();
        } catch (\Throwable $error) {
            ob_end_clean();

            throw $error;
        }
        if ($noise !== '') {
            throw new \RuntimeException(
                'RuleReplay PHP project files must not write to stdout.',
            );
        }

        if ($definition instanceof self) {
            $project = $definition;
        } elseif (is_array($definition)) {
            $laws = [];
            foreach ($definition as $law) {
                $validatedLaw = self::law($law);
                if ($validatedLaw === null) {
                    throw new \UnexpectedValueException(
                        'A RuleReplay PHP project file must return Project or a list of laws.',
                    );
                }
                $laws[] = $validatedLaw;
            }
            $project = new self(
                pathinfo($resolved, PATHINFO_FILENAME),
                $laws,
            );
        } else {
            throw new \UnexpectedValueException(
                'A RuleReplay PHP project file must return Project or a list of laws.',
            );
        }
        $project->bindSource($resolved);

        return $project;
    }

    /**
     * @return array<string, mixed>
     */
    public function manifest(): array
    {
        if ($this->source === null) {
            throw new \LogicException(
                'RuleReplay PHP project source is not bound.',
            );
        }

        return [
            'protocolVersion' => 1,
            'project' => $this->name,
            'runtime' => [
                'language' => 'php',
                'version' => PHP_VERSION,
                ...($this->framework === null
                    ? []
                    : ['framework' => $this->framework]),
            ],
            'fingerprint' => $this->fingerprint(),
            'laws' => array_map(
                static fn(Law $law): array =>
                    $law->manifest(),
                array_values($this->laws),
            ),
        ];
    }

    /**
     * @param array<string, mixed> $payload
     */
    public function invoke(
        string $lawId,
        string $callback,
        array $payload,
        RunContext $context,
    ): mixed {
        $law = $this->laws[$lawId] ?? null;
        if ($law === null) {
            throw new \InvalidArgumentException(
                "Unknown RuleReplay PHP law \"{$lawId}\".",
            );
        }

        return $law->invoke($callback, $payload, $context);
    }

    private function bindSource(string $source): void
    {
        if ($this->source !== null && $this->source !== $source) {
            throw new \LogicException(
                'RuleReplay PHP project is already bound to another source.',
            );
        }
        $this->source = $source;
        foreach ($this->laws as $law) {
            $law->bindSource($source);
        }
    }

    private function fingerprint(): string
    {
        if ($this->source === null) {
            throw new \LogicException(
                'RuleReplay PHP project source is not bound.',
            );
        }
        $files = [$this->source];
        foreach ($this->fingerprintFiles as $file) {
            $resolved = realpath(
                str_starts_with($file, DIRECTORY_SEPARATOR)
                    ? $file
                    : dirname($this->source) .
                        DIRECTORY_SEPARATOR .
                        $file,
            );
            if ($resolved === false || !is_file($resolved)) {
                throw new \RuntimeException(
                    "RuleReplay PHP fingerprint file not found: {$file}",
                );
            }
            $files[] = $resolved;
        }
        $composerLock = self::findComposerLock(
            dirname($this->source),
        );
        if ($composerLock !== null) {
            $files[] = $composerLock;
        }
        $files = array_values(array_unique($files));
        sort($files, SORT_STRING);

        $hash = hash_init('sha256');
        hash_update($hash, "rulereplay-php-sdk:1\n");
        hash_update($hash, 'php:' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . "\n");
        foreach ($files as $file) {
            $bytes = file_get_contents($file);
            if ($bytes === false) {
                throw new \RuntimeException(
                    "Unable to read RuleReplay PHP fingerprint file: {$file}",
                );
            }
            hash_update($hash, basename($file) . "\0");
            hash_update($hash, $bytes);
            hash_update($hash, "\0");
        }

        return 'sha256:' . hash_final($hash);
    }

    private static function findComposerLock(
        string $directory,
    ): ?string {
        $current = realpath($directory);
        while ($current !== false) {
            $candidate = $current . DIRECTORY_SEPARATOR . 'composer.lock';
            if (is_file($candidate)) {
                return $candidate;
            }
            $parent = dirname($current);
            if ($parent === $current) {
                return null;
            }
            $current = $parent;
        }

        return null;
    }

    private static function law(mixed $value): ?Law
    {
        return $value instanceof Law ? $value : null;
    }
}
