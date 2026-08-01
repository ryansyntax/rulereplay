export const RULEREPLAY_WORKER_PROTOCOL = 'rulereplay-worker';
export const RULEREPLAY_WORKER_PROTOCOL_VERSION = 1;
export const DEFAULT_PROTOCOL_MESSAGE_LIMIT = 1024 * 1024;

export type JsonPrimitive = boolean | null | number | string;

export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface ProtocolError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
  readonly data?: JsonValue;
}

interface ProtocolEnvelope {
  readonly protocol: typeof RULEREPLAY_WORKER_PROTOCOL;
  readonly version: typeof RULEREPLAY_WORKER_PROTOCOL_VERSION;
}

export interface ProtocolRequest extends ProtocolEnvelope {
  readonly type: 'request';
  readonly id: string;
  readonly method: string;
  readonly params: JsonValue;
}

export type ProtocolResponse =
  | (ProtocolEnvelope & {
      readonly type: 'response';
      readonly id: string;
      readonly ok: true;
      readonly result: JsonValue;
    })
  | (ProtocolEnvelope & {
      readonly type: 'response';
      readonly id: string;
      readonly ok: false;
      readonly error: ProtocolError;
    });

export interface ProtocolEvent extends ProtocolEnvelope {
  readonly type: 'event';
  readonly id: string;
  readonly requestId: string;
  readonly event: string;
  readonly data: JsonValue;
}

export type ProtocolEventResult =
  | (ProtocolEnvelope & {
      readonly type: 'event-result';
      readonly id: string;
      readonly ok: true;
      readonly result: JsonValue;
    })
  | (ProtocolEnvelope & {
      readonly type: 'event-result';
      readonly id: string;
      readonly ok: false;
      readonly error: ProtocolError;
    });

export type ProtocolMessage =
  | ProtocolRequest
  | ProtocolResponse
  | ProtocolEvent
  | ProtocolEventResult;

export interface WorkerHandshake {
  readonly protocol: typeof RULEREPLAY_WORKER_PROTOCOL;
  readonly version: typeof RULEREPLAY_WORKER_PROTOCOL_VERSION;
  readonly runtime: {
    readonly language: string;
    readonly version: string;
  };
  readonly capabilities: readonly string[];
}

export type GeneratorDescriptor =
  | {
      readonly type: 'constant';
      readonly value: unknown;
    }
  | {
      readonly type: 'boolean';
    }
  | {
      readonly type: 'integer';
      readonly min: number;
      readonly max: number;
    }
  | {
      readonly type: 'float';
      readonly min: number;
      readonly max: number;
    }
  | {
      readonly type: 'string';
      readonly minLength: number;
      readonly maxLength: number;
      readonly alphabet?: string;
    }
  | {
      readonly type: 'uuid';
    }
  | {
      readonly type: 'web-url';
    }
  | {
      readonly type: 'array';
      readonly items: GeneratorDescriptor;
      readonly minLength: number;
      readonly maxLength: number;
    }
  | {
      readonly type: 'record';
      readonly fields: Readonly<
        Record<string, GeneratorDescriptor>
      >;
    }
  | {
      readonly type: 'tuple';
      readonly items: readonly GeneratorDescriptor[];
    }
  | {
      readonly type: 'one-of';
      readonly variants: readonly GeneratorDescriptor[];
    }
  | {
      readonly type: 'option';
      readonly value: GeneratorDescriptor;
      readonly nil?: unknown;
      readonly frequency?: number;
    };

export interface RemoteLawTierPreference {
  readonly runs?: number;
  readonly promote?:
    | 'always'
    | 'minimal-counterexamples'
    | 'confirmed-postgres-failures'
    | 'never';
}

interface RemoteLawBase {
  readonly protocolVersion: 1;
  readonly id: string;
  readonly description?: string;
  readonly given: GeneratorDescriptor;
  readonly tags?: readonly string[];
  readonly covers?: readonly string[];
  readonly tiers?: Readonly<
    Record<string, RemoteLawTierPreference>
  >;
  readonly source?: string;
  readonly behaviorFingerprint?: unknown;
}

export interface RemoteInvariantLaw extends RemoteLawBase {
  readonly kind: 'invariant';
  readonly callbacks: {
    readonly run: string;
    readonly observe?: string;
    readonly must: string;
  };
}

export interface RemoteMetamorphLaw extends RemoteLawBase {
  readonly kind: 'metamorph';
  readonly transformations: readonly string[];
  readonly callbacks: {
    readonly change: string;
    readonly run: string;
    readonly observe?: string;
    readonly must: string;
  };
}

export interface RemoteParityLaw extends RemoteLawBase {
  readonly kind: 'parity';
  readonly authorities: Readonly<Record<string, string>>;
  readonly callbacks: {
    readonly observe?: string;
    readonly must: string;
  };
}

export interface RemoteAtomicLaw extends RemoteLawBase {
  readonly kind: 'atomic';
  readonly failAt: readonly string[];
  readonly callbacks: {
    readonly act: string;
    readonly observe: string;
    readonly reset?: string;
    readonly must: string;
  };
}

export interface RemoteRaceSchedule {
  readonly version: 1;
  readonly name: string;
  readonly timeoutMs: number;
  readonly turns: readonly {
    readonly contender: number;
    readonly checkpoint: string;
  }[];
}

export interface RemoteRaceLaw extends RemoteLawBase {
  readonly kind: 'race';
  readonly contenders: {
    readonly count: number;
    readonly isWinner?: string;
  };
  readonly schedule?: RemoteRaceSchedule;
  readonly callbacks: {
    readonly act: string;
    readonly observe: string;
    readonly must: string;
  };
}

export type RemoteLawManifest =
  | RemoteInvariantLaw
  | RemoteMetamorphLaw
  | RemoteParityLaw
  | RemoteAtomicLaw
  | RemoteRaceLaw;

export interface RemoteProjectManifest {
  readonly protocolVersion: 1;
  readonly project: string;
  readonly runtime: {
    readonly language: string;
    readonly version: string;
    readonly framework?: string;
  };
  readonly fingerprint: string;
  readonly laws: readonly RemoteLawManifest[];
}

export interface RemoteInvocationContext {
  readonly lawId: string;
  readonly tier: string;
  readonly seed: number;
  readonly run: number;
  readonly path?: string;
  readonly contender?: number;
}

export interface RemoteInvocation {
  readonly lawId: string;
  readonly callback: string;
  readonly payload: unknown;
  readonly context: RemoteInvocationContext;
}
