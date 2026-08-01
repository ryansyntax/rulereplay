<?php

declare(strict_types=1);

namespace RuleReplay\Tests;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use RuleReplay\Generators;
use RuleReplay\Record;

final class GeneratorsTest extends TestCase
{
    public function testNestedDescriptorsPreserveTheirShape(): void
    {
        $descriptor = Generators::record([
            'slug' => Generators::string(
                minLength: 2,
                maxLength: 12,
                alphabet: 'abc123',
            ),
            'targets' => Generators::array(
                Generators::webUrl(),
                minLength: 1,
                maxLength: 3,
            ),
            'enabled' => Generators::boolean(),
        ])->descriptor();

        self::assertSame('record', $descriptor['type']);
        $fields = $descriptor['fields'];
        self::assertIsArray($fields);
        $slug = $fields['slug'];
        self::assertIsArray($slug);
        self::assertSame(
            'abc123',
            $slug['alphabet'],
        );
        $targets = $fields['targets'];
        self::assertIsArray($targets);
        $items = $targets['items'];
        self::assertIsArray($items);
        self::assertSame(
            'web-url',
            $items['type'],
        );
        $enabled = $fields['enabled'];
        self::assertIsArray($enabled);
        self::assertSame(
            'boolean',
            $enabled['type'],
        );
    }

    public function testEmptyRecordUsesAnExplicitObject(): void
    {
        $descriptor = Generators::record([])->descriptor();

        self::assertInstanceOf(
            Record::class,
            $descriptor['fields'],
        );
    }

    /**
     * @return iterable<string, array{0: callable(): mixed}>
     */
    public static function invalidDefinitions(): iterable
    {
        yield 'reversed integer bounds' => [
            static fn(): mixed =>
                Generators::integer(2, 1),
        ];
        yield 'duplicate Unicode alphabet' => [
            static fn(): mixed =>
                Generators::string(0, 1, 'åå'),
        ];
        yield 'empty one-of' => [
            static fn(): mixed => Generators::oneOf(),
        ];
        yield 'invalid option frequency' => [
            static fn(): mixed =>
                Generators::option(
                    Generators::boolean(),
                    frequency: 1.0,
                ),
        ];
    }

    #[DataProvider('invalidDefinitions')]
    public function testInvalidDefinitionsFailClosed(
        callable $definition,
    ): void {
        $this->expectException(
            \InvalidArgumentException::class,
        );

        $definition();
    }
}
