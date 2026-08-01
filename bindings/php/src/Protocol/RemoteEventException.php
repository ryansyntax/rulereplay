<?php

declare(strict_types=1);

namespace RuleReplay\Protocol;

final class RemoteEventException extends ProtocolException
{
    public function __construct(
        public readonly string $remoteName,
        string $message,
    ) {
        parent::__construct($message);
    }
}
