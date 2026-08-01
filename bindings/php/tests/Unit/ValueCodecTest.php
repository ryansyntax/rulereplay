<?php

declare(strict_types=1);

namespace RuleReplay\Tests;

use PHPUnit\Framework\TestCase;
use RuleReplay\BigInteger;
use RuleReplay\Bytes;
use RuleReplay\Protocol\ProtocolException;
use RuleReplay\Protocol\ValueCodec;
use RuleReplay\Record;

final class ValueCodecTest extends TestCase
{
    public function testPortableValuesRoundTripWithoutLosingType(): void
    {
        $value = [
            'bigint' => new BigInteger('9007199254740992'),
            'bytes' => new Bytes("\x00\xFF"),
            'date' => new \DateTimeImmutable(
                '2026-07-28T12:34:56.789Z',
            ),
            'negativeZero' => -0.0,
            'reserved' => [
                '$ruleReplayProtocol' => ['ordinary-data'],
            ],
        ];

        $decoded = ValueCodec::fromJson(
            ValueCodec::toJson($value),
        );

        self::assertIsArray($decoded);
        self::assertInstanceOf(
            BigInteger::class,
            $decoded['bigint'],
        );
        self::assertSame(
            '9007199254740992',
            (string) $decoded['bigint'],
        );
        self::assertInstanceOf(
            Bytes::class,
            $decoded['bytes'],
        );
        self::assertSame(
            "\x00\xFF",
            $decoded['bytes']->value(),
        );
        self::assertInstanceOf(
            \DateTimeImmutable::class,
            $decoded['date'],
        );
        self::assertSame(
            '2026-07-28T12:34:56.789Z',
            $decoded['date']->format(
                'Y-m-d\TH:i:s.v\Z',
            ),
        );
        self::assertSame(
            '-0',
            json_encode($decoded['negativeZero']),
        );
        $reserved = $decoded['reserved'];
        self::assertIsArray($reserved);
        self::assertSame(
            ['ordinary-data'],
            $reserved['$ruleReplayProtocol'],
        );
    }

    public function testEmptyObjectsRemainDistinctFromLists(): void
    {
        $decoded = ValueCodec::fromJson('{}');

        self::assertInstanceOf(Record::class, $decoded);
        self::assertSame('{}', ValueCodec::toJson($decoded));
        self::assertSame([], $decoded->toArray());
    }

    public function testNumericStringRecordKeysRemainStrings(): void
    {
        $decoded = ValueCodec::fromJson(
            '{"1":"first","01":"leading"}',
        );

        self::assertInstanceOf(Record::class, $decoded);
        self::assertSame('first', $decoded['1']);
        self::assertSame('leading', $decoded['01']);
        self::assertSame(
            '{"1":"first","01":"leading"}',
            ValueCodec::toJson($decoded),
        );
        $this->expectException(\LogicException::class);
        self::assertSame([], $decoded->toArray());
    }

    public function testUnsupportedObjectsFailClosed(): void
    {
        $this->expectException(ProtocolException::class);
        $this->expectExceptionMessage(
            'do not support object type',
        );

        ValueCodec::encode(new \ArrayObject());
    }

    public function testExtendedYearDatesFailClosed(): void
    {
        $this->expectException(ProtocolException::class);
        $this->expectExceptionMessage(
            'four-digit UTC year',
        );

        ValueCodec::encode(
            new \DateTimeImmutable(
                '+10000-01-01T00:00:00.000Z',
            ),
        );
    }
}
