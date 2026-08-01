import {
  RULEREPLAY_WORKER_PROTOCOL,
  decodeProtocolValue,
  encodeProtocolValue,
  parseProtocolMessage,
  protocolMessage,
  validateProjectManifest,
  validateWorkerHandshake,
} from '@rulereplay/protocol';
import {
  describe,
  expect,
  it,
} from 'vitest';

describe('@rulereplay/protocol values', () => {
  it('round-trips portable extended values and reserved object keys', () => {
    const value = {
      count: 9_223_372_036_854_775_807n,
      createdAt: new Date('2026-07-28T00:00:00.000Z'),
      bytes: Uint8Array.from([0, 1, 2, 255]),
      negativeZero: -0,
      nested: {
        $ruleReplayProtocol: ['ordinary', 'product', 'data'],
      },
    };
    const revived = decodeProtocolValue(
      encodeProtocolValue(value),
    ) as typeof value;

    expect(revived.count).toBe(value.count);
    expect(revived.createdAt).toEqual(value.createdAt);
    expect([...revived.bytes]).toEqual([0, 1, 2, 255]);
    expect(Object.is(revived.negativeZero, -0)).toBe(true);
    expect(revived.nested).toEqual(value.nested);
  });

  it('fails closed for cycles, unsafe integers, and unsupported objects', () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;

    for (const value of [
      cyclic,
      Number.MAX_SAFE_INTEGER + 1,
      new Map(),
      Symbol('local'),
      () => undefined,
    ]) {
      expect(() => encodeProtocolValue(value)).toThrow();
    }
  });

  it('rejects noncanonical and cross-runtime ambiguous values', () => {
    for (const value of [
      { $ruleReplayProtocol: 'unescaped' },
      { $ruleReplayProtocol: ['ordinary'], other: true },
      { '': true },
      '\ud800',
    ]) {
      expect(() =>
        decodeProtocolValue(value as never),
      ).toThrow();
    }
    expect(() =>
      decodeProtocolValue({
        $ruleReplayProtocol: ['bigint', '-0'],
      }),
    ).toThrow();
    expect(() =>
      encodeProtocolValue(
        new Date('+010000-01-01T00:00:00.000Z'),
      ),
    ).toThrow();
  });

  it('canonically orders escaped record entries', () => {
    expect(
      encodeProtocolValue({
        constructor: 'third',
        $ruleReplayProtocol: 'first',
        ['__proto__']: 'second',
      }),
    ).toEqual({
      $ruleReplayProtocol: [
        'object',
        [
          ['$ruleReplayProtocol', 'first'],
          ['__proto__', 'second'],
          ['constructor', 'third'],
        ],
      ],
    });
  });
});

describe('@rulereplay/protocol messages', () => {
  it('constructs and strictly parses a request envelope', () => {
    const message = protocolMessage({
      type: 'request',
      id: 'request:1',
      method: 'manifest',
      params: {},
    });
    expect(
      parseProtocolMessage(JSON.stringify(message)),
    ).toEqual(message);
    expect(message.protocol).toBe(RULEREPLAY_WORKER_PROTOCOL);
  });

  it('rejects unknown versions, fields, and oversized input', () => {
    const request = protocolMessage({
      type: 'request',
      id: 'request:1',
      method: 'manifest',
      params: {},
    });
    expect(() =>
      parseProtocolMessage(
        JSON.stringify({ ...request, version: 2 }),
      ),
    ).toThrow(/Unsupported/);
    expect(() =>
      parseProtocolMessage(
        JSON.stringify({ ...request, extra: true }),
      ),
    ).toThrow(/unexpected field/);
    expect(() =>
      parseProtocolMessage(JSON.stringify(request), {
        maxBytes: 8,
      }),
    ).toThrow(/exceeds/);
  });

  it('strictly validates worker handshakes', () => {
    const handshake = {
      protocol: 'rulereplay-worker',
      version: 1,
      runtime: {
        language: 'php',
        version: '8.5.0',
      },
      capabilities: ['manifest', 'invoke'],
    };
    expect(validateWorkerHandshake(handshake)).toEqual(
      handshake,
    );
    expect(() =>
      validateWorkerHandshake({
        ...handshake,
        capabilities: ['invoke', 'invoke'],
      }),
    ).toThrow(/duplicates/);
    expect(() =>
      validateWorkerHandshake({
        ...handshake,
        runtime: {
          ...handshake.runtime,
          extra: true,
        },
      }),
    ).toThrow(/unexpected field/);
  });
});

describe('@rulereplay/protocol manifests', () => {
  const manifest = {
    protocolVersion: 1,
    project: 'php-url-shortener',
    runtime: {
      language: 'php',
      version: '8.4.10',
    },
    fingerprint: 'sha256:project',
    laws: [
      {
        protocolVersion: 1,
        kind: 'invariant',
        id: 'links.redirects-to-target',
        given: {
          type: 'record',
          fields: {
            slug: {
              type: 'string',
              minLength: 1,
              maxLength: 12,
              alphabet: 'abc123',
            },
          },
        },
        callbacks: {
          run: 'run',
          must: 'must',
        },
      },
    ],
  };

  it('validates a strict project and generator manifest', () => {
    expect(validateProjectManifest(manifest)).toEqual(manifest);
  });

  it('rejects duplicate ids and unknown generator fields', () => {
    expect(() =>
      validateProjectManifest({
        ...manifest,
        laws: [...manifest.laws, manifest.laws[0]],
      }),
    ).toThrow(/duplicate law ids/);
    expect(() =>
      validateProjectManifest({
        ...manifest,
        laws: [
          {
            ...manifest.laws[0],
            given: {
              ...manifest.laws[0]!.given,
              unversioned: true,
            },
          },
        ],
      }),
    ).toThrow(/unexpected field/);
  });
});
