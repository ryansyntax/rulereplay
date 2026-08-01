<?php

declare(strict_types=1);

namespace RuleReplay\Tests;

use PHPUnit\Framework\TestCase;
use RuleReplay\Project;

final class ProjectTest extends TestCase
{
    public function testFixturePublishesAllFiveLawKinds(): void
    {
        $project = Project::load(
            dirname(__DIR__) . '/fixtures/project.php',
        );
        $manifest = $project->manifest();

        self::assertSame(
            'php-sdk-fixture',
            $manifest['project'],
        );
        $laws = $manifest['laws'];
        self::assertIsArray($laws);
        $kinds = [];
        foreach ($laws as $law) {
            self::assertIsArray($law);
            $kind = $law['kind'] ?? null;
            self::assertIsString($kind);
            $kinds[] = $kind;
        }
        self::assertSame(
            [
                'invariant',
                'metamorph',
                'parity',
                'atomic',
                'race',
            ],
            $kinds,
        );
        $fingerprint = $manifest['fingerprint'];
        self::assertIsString($fingerprint);
        self::assertStringStartsWith(
            'sha256:',
            $fingerprint,
        );
    }

    public function testProjectFilesCannotWriteToStdout(): void
    {
        $path = tempnam(
            sys_get_temp_dir(),
            'rulereplay-noisy-project-',
        );
        self::assertNotFalse($path);

        try {
            file_put_contents(
                $path,
                <<<'PHP'
<?php

echo 'noise';

return new \RuleReplay\Project('noisy', []);
PHP,
            );

            $this->expectException(
                \RuntimeException::class,
            );
            $this->expectExceptionMessage(
                'must not write to stdout',
            );

            Project::load($path);
        } finally {
            @unlink($path);
        }
    }
}
