import {
  mkdtemp,
  readFile,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import {
  RuleReplayConfigurationError,
  ConcurrencyBarrier,
  MemoryCache,
  ReceiptStore,
  agree,
  allOrNothing,
  atomic,
  between,
  canonical,
  clearRegistry,
  contentHash,
  defineTier,
  generatedWorld,
  invariant,
  migrateReceipt,
  metamorph,
  oneWinner,
  parity,
  pipe,
  race,
  readReceipt,
  redact,
  replayLaw,
  runLaw,
  runLawTiers,
  runLaws,
  semanticDiff,
  stableParse,
  stableStringify,
  transform,
  unchanged,
  sometimes,
} from '@rulereplay/core';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

describe('law definitions and execution', () => {
  it('executes all five public law primitives', async () => {
    const invariantLaw = invariant({
      id: 'numbers.double-is-even',
      given: fc.integer(),
      run: value => value * 2,
      must: ({ result }) => {
        expect(result % 2 === 0).toBe(true);
      },
    });

    const metamorphicLaw = metamorph({
      id: 'collections.order-does-not-change-total',
      given: [1, 2, 3],
      change: transform('reverse order', values => values.reverse()),
      run: values => values.reduce((sum, value) => sum + value, 0),
      must: unchanged(),
    });

    const parityLaw = parity({
      id: 'totals.independent-authorities-agree',
      given: [1, 2, 3],
      authorities: {
        reducer: values =>
          values.reduce((sum, value) => sum + value, 0),
        loop: values => {
          let total = 0;
          for (const value of values) total += value;
          return total;
        },
      },
      must: agree(),
    });

    type AtomicWorld = {
      effects: {
        request: boolean;
        audit: boolean;
        outbox: boolean;
      };
    };
    const atomicLaw = atomic<AtomicWorld, AtomicWorld['effects']>({
      id: 'submission.effects-commit-together',
      given: {
        effects: {
          request: false,
          audit: false,
          outbox: false,
        },
      },
      failAt: ['after-request', 'after-audit'],
      async act(world, { probe }) {
        const draft = structuredClone(world.effects);
        draft.request = true;
        await probe.hit('after-request');
        draft.audit = true;
        await probe.hit('after-audit');
        draft.outbox = true;
        world.effects = draft;
      },
      observe: world => structuredClone(world.effects),
      must: allOrNothing({
        effects: ['request', 'audit', 'outbox'],
      }),
    });

    type RaceWorld = {
      claimed: boolean;
      providerCalls: number;
    };
    const raceLaw = race<RaceWorld, RaceWorld>({
      id: 'reminders.one-delivery-wins',
      given: {
        claimed: false,
        providerCalls: 0,
      },
      contenders: {
        count: 8,
        act(world) {
          if (world.claimed) return { status: 429 };
          world.claimed = true;
          world.providerCalls += 1;
          return { status: 202 };
        },
      },
      observe: world => structuredClone(world),
      must: oneWinner({
        loserStatus: 429,
        providerCalls: 1,
      }),
    });

    for (const law of [
      invariantLaw,
      metamorphicLaw,
      parityLaw,
      atomicLaw,
      raceLaw,
    ]) {
      const result = await runLaw(law, {
        runs: law.kind === 'invariant' ? 25 : 1,
        receipts: false,
        cache: false,
        seed: 42,
      });
      expect(
        result.status,
        `${law.id}: ${result.finding?.receipt.error.message ?? ''}`,
      ).toBe('passed');
    }
  });

  it('rejects vague parity authority names and duplicate law ids', () => {
    expect(() =>
      parity({
        id: 'bad.authorities',
        given: 1,
        authorities: {
          expected: value => value,
          actual: value => value,
        },
        must: agree(),
      }),
    ).toThrow(RuleReplayConfigurationError);

    invariant({
      id: 'unique.law',
      given: 1,
      run: value => value,
      must: () => undefined,
    });
    expect(() =>
      invariant({
        id: 'unique.law',
        given: 1,
        run: value => value,
        must: () => undefined,
      }),
    ).toThrow(/already registered/);
  });

  it('isolates each parity authority from mutations made by its peers', async () => {
    const law = parity({
      id: 'parity.authorities-receive-isolated-worlds',
      given: { values: [] as string[] },
      authorities: {
        core: world => {
          world.values.push('core');
          return world.values.length;
        },
        report: world => {
          world.values.push('report');
          return world.values.length;
        },
      },
      must: agree(),
    });
    const result = await runLaw(law, {
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('passed');
    expect(law.given).toEqual({ values: [] });
  });

  it('settles every parity authority before tier cleanup and preserves completed observations', async () => {
    let slowAuthorityCompleted = false;
    const law = parity({
      id: 'parity.authorities-settle-before-cleanup',
      given: true,
      authorities: {
        failing: async () => {
          await new Promise(resolve => setTimeout(resolve, 2));
          throw new Error('authority failed');
        },
        healthy: async () => {
          await new Promise(resolve => setTimeout(resolve, 20));
          slowAuthorityCompleted = true;
          return { status: 'RED' };
        },
      },
      must: agree(),
    });
    const result = await runLaw(law, {
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('failed');
    expect(slowAuthorityCompleted).toBe(true);
    expect(result.finding?.receipt.observations).toEqual({
      healthy: { status: 'RED' },
    });
  });

  it('cleans up a tier when setup fails after acquiring resources', async () => {
    const lifecycle: string[] = [];
    let acquired = false;
    const tier = defineTier({
      name: 'partial-setup',
      async setup() {
        acquired = true;
        lifecycle.push('setup');
        throw new Error('setup failed');
      },
      async teardown() {
        lifecycle.push('teardown');
        acquired = false;
      },
    });
    const law = invariant({
      id: 'tiers.partial-setup-is-cleaned',
      given: true,
      run: value => value,
      must: () => undefined,
    });

    await expect(
      runLaw(law, {
        tier,
        runs: 1,
        seed: 19,
        cache: false,
        receipts: false,
      }),
    ).rejects.toThrow('setup failed');
    expect(acquired).toBe(false);
    expect(lifecycle).toEqual(['setup', 'teardown']);
  });

  it('rejects an authoritative tier without an execution boundary', () => {
    expect(() =>
      defineTier({
        name: 'route',
        authoritative: true,
      }),
    ).toThrow(
      'Authoritative tier "route" requires an execute boundary',
    );
  });

  it('preserves both the law and teardown failures', async () => {
    const tier = defineTier({
      name: 'failing-cleanup',
      async teardown() {
        throw new Error('cleanup failed');
      },
    });
    const law = invariant({
      id: 'tiers.semantic-and-cleanup-errors-are-preserved',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('semantic contradiction');
      },
    });

    const failure = await runLaw(law, {
      tier,
      runs: 1,
      seed: 20,
      cache: false,
      receipts: false,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(
      (failure as AggregateError).errors.map(error =>
        error instanceof Error ? error.message : String(error),
      ),
    ).toEqual([
      'semantic contradiction',
      'cleanup failed',
    ]);
  });

  it('fails closed on invalid assertions and empty transform pipes', () => {
    expect(() =>
      invariant({
        id: 'invalid.missing-assertion',
        given: true,
        run: value => value,
        must: undefined as never,
      }),
    ).toThrow(/must assertion/);
    expect(() => pipe()).toThrow(/at least one/);
    expect(() =>
      parity({
        id: 'invalid.empty-authority-name',
        given: true,
        authorities: {
          '': value => value,
          core: value => value,
        },
        must: agree(),
      }),
    ).toThrow(/authority name/);
  });

  it('records named composed transformations on failure', async () => {
    const law = metamorph({
      id: 'labels.accidental-semantic-change',
      given: { label: 'one', siblings: [] as string[] },
      change: pipe(
        transform('rename label', world => ({
          ...world,
          label: 'two',
        })),
        transform('add unrelated sibling', world => ({
          ...world,
          siblings: [...world.siblings, 'other'],
        })),
      ),
      run: world => world,
      must: unchanged(),
    });
    const result = await runLaw(law, {
      runs: 1,
      receipts: false,
      cache: false,
      seed: 7,
    });
    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.transformations).toEqual([
      'rename label',
      'add unrelated sibling',
    ]);
    expect(result.finding?.receipt.error.message).toContain(
      'rename label → add unrelated sibling',
    );
  });
});

describe('atomic outcome integrity', () => {
  type World = {
    effects: {
      record: boolean;
      audit: boolean;
    };
  };

  const initial = (): World => ({
    effects: {
      record: false,
      audit: false,
    },
  });

  it('rejects an operation that swallows its injected failpoint', async () => {
    const law = atomic<World, World['effects']>({
      id: 'atomic.swallowed-failpoint-is-not-proof',
      given: initial(),
      failAt: ['after-record'],
      async act(world, { probe }) {
        const draft = {
          record: true,
          audit: true,
        };
        try {
          await probe.hit('after-record');
        } catch {
          // Deliberately broken production behaviour.
        }
        world.effects = draft;
      },
      observe: world => structuredClone(world.effects),
      must: allOrNothing({
        effects: ['record', 'audit'],
      }),
    });
    const result = await runLaw(law, {
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'swallowed or reported success',
    );
  });

  it('requires an explicit policy for a post-commit failure', async () => {
    const definition = (
      allowCommittedOnFailure: boolean,
      id: string,
    ) =>
      atomic<World, World['effects']>({
        id,
        given: initial(),
        failAt: ['after-commit'],
        async act(world, { probe }) {
          world.effects = {
            record: true,
            audit: true,
          };
          await probe.hit('after-commit');
        },
        observe: world => structuredClone(world.effects),
        must: allOrNothing({
          effects: ['record', 'audit'],
          allowCommittedOnFailure,
        }),
      });
    const rejected = await runLaw(
      definition(
        false,
        'atomic.post-commit-failure-must-be-explicit',
      ),
      {
        runs: 1,
        seed: 1,
        cache: false,
        receipts: false,
      },
    );
    const accepted = await runLaw(
      definition(
        true,
        'atomic.explicit-post-commit-failure-policy',
      ),
      {
        runs: 1,
        seed: 1,
        cache: false,
        receipts: false,
      },
    );
    expect(rejected.status).toBe('failed');
    expect(rejected.finding?.receipt.error.message).toContain(
      'reported failure after every observed effect committed',
    );
    expect(accepted.status).toBe('passed');
  });
});

describe('generation, shrinking, replay, and caching', () => {
  it('builds product-shaped worlds with convenience generators', () => {
    const arbitrary = generatedWorld({
      sites: between(1, 3),
      repeatedTypes: sometimes({ frequency: 0.75 }),
      stableLabel: 'required evidence',
    });
    const samples = fc.sample(arbitrary, {
      seed: 12,
      numRuns: 20,
    });
    expect(samples).toHaveLength(20);
    expect(
      samples.every(
        sample =>
          sample.sites >= 1 &&
          sample.sites <= 3 &&
          sample.stableLabel === 'required evidence',
      ),
    ).toBe(true);
  });

  it('shrinks a generated contradiction and replays its exact world', async () => {
    const law = invariant({
      id: 'numbers.only-zero-is-allowed',
      given: fc.integer({ min: 0, max: 100 }),
      run: value => value,
      must: ({ result }) => {
        if (result !== 0) throw new Error('non-zero');
      },
    });
    const result = await runLaw(law, {
      runs: 100,
      receipts: false,
      cache: false,
      seed: 20260725,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.world).toBe(1);
    expect(result.finding?.receipt.path).not.toBe('');
    const shrink = result.finding!.receipt.shrink;
    expect(shrink).toEqual(
      expect.objectContaining({
        source: 'fast-check',
        complete: true,
        seed: 20260725,
        path: result.finding!.receipt.path,
        count: result.finding!.receipt.shrinkCount,
      }),
    );
    expect(shrink.initial?.index).toBe(0);
    expect(shrink.initial?.world).not.toBe(0);
    expect(shrink.accepted).toHaveLength(shrink.count);
    expect(shrink.accepted.at(-1)?.world).toBe(1);
    expect(shrink.final).toEqual({
      index: shrink.count,
      path: result.finding!.receipt.path,
      world: 1,
    });
    expect(shrink.durationMs).toBeGreaterThanOrEqual(0);

    const replayed = await replayLaw(
      law,
      result.finding!.receipt,
      {
        receipts: false,
        cache: false,
      },
    );
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toBe(1);
    expect(replayed.finding?.receipt.shrink).toEqual(
      expect.objectContaining({
        source: 'single-case',
        complete: true,
        count: 0,
      }),
    );
  });

  it('caches deterministic successful pure runs', async () => {
    const run = vi.fn((value: number) => value);
    const law = invariant({
      id: 'cache.stable-pure-law',
      behaviorFingerprint: 'stable-pure-law:v1',
      given: 1,
      run,
      must: () => undefined,
    });
    const cache = new MemoryCache();
    const first = await runLaw(law, {
      runs: 3,
      seed: 11,
      cache,
      receipts: false,
    });
    const second = await runLaw(law, {
      runs: 3,
      seed: 11,
      cache,
      receipts: false,
    });
    expect(first.status).toBe('passed');
    expect(second.status).toBe('cached');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not cache closed-over behavior without an explicit semantic fingerprint', async () => {
    const cache = new MemoryCache();
    const executions = vi.fn();
    const capturedLaw = (captured: boolean) =>
      invariant({
        id: 'cache.closed-over-behavior-is-safe-by-default',
        given: true,
        run: () => {
          executions();
          return captured;
        },
        must: ({ result }) => {
          if (!result) throw new Error('captured behavior changed');
        },
      });

    const first = await runLaw(capturedLaw(true), {
      runs: 1,
      seed: 17,
      cache,
      receipts: false,
    });
    clearRegistry();
    const changed = await runLaw(capturedLaw(false), {
      runs: 1,
      seed: 17,
      cache,
      receipts: false,
    });

    expect(first.status).toBe('passed');
    expect(first.metrics.cache.enabled).toBe(false);
    expect(changed.status).toBe('failed');
    expect(executions).toHaveBeenCalledTimes(2);
  });

  it('invalidates a pure cache entry when an arbitrary changes', async () => {
    const cache = new MemoryCache();
    const firstRun = vi.fn((value: number) => value);
    const firstLaw = invariant({
      id: 'cache.generator-structure-is-fingerprinted',
      behaviorFingerprint: 'generator-fingerprint-law:v1',
      given: fc.integer({ min: 0, max: 10 }),
      run: firstRun,
      must: () => undefined,
    });
    const first = await runLaw(firstLaw, {
      runs: 3,
      seed: 11,
      cache,
      receipts: false,
    });

    clearRegistry();
    const secondRun = vi.fn((value: number) => value);
    const secondLaw = invariant({
      id: 'cache.generator-structure-is-fingerprinted',
      behaviorFingerprint: 'generator-fingerprint-law:v1',
      given: fc.integer({ min: 0, max: 20 }),
      run: secondRun,
      must: () => undefined,
    });
    const second = await runLaw(secondLaw, {
      runs: 3,
      seed: 11,
      cache,
      receipts: false,
    });

    expect(first.status).toBe('passed');
    expect(second.status).toBe('passed');
    expect(secondRun).toHaveBeenCalledTimes(3);
  });

  it('treats known-success cache outages as optional optimization failures', async () => {
    const execute = vi.fn((value: boolean) => value);
    const law = invariant({
      id: 'cache.backend-outages-do-not-change-results',
      behaviorFingerprint: 'cache-backend-outage:v1',
      given: true,
      run: execute,
      must: () => undefined,
    });
    const readFailureCache = {
      async get(): Promise<undefined> {
        throw new Error('cache read unavailable');
      },
      async set(): Promise<void> {},
      async delete(): Promise<void> {},
    };
    const writeFailureCache = {
      async get(): Promise<undefined> {
        return undefined;
      },
      async set(): Promise<void> {
        throw new Error('cache write unavailable');
      },
      async delete(): Promise<void> {},
    };

    await expect(
      runLaw(law, {
        runs: 1,
        seed: 71,
        cache: readFailureCache,
        receipts: false,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ status: 'passed' }),
    );
    await expect(
      runLaw(law, {
        runs: 1,
        seed: 72,
        cache: writeFailureCache,
        receipts: false,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ status: 'passed' }),
    );
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('promotes only a minimal counterexample into a realistic tier', async () => {
    const promoted: unknown[] = [];
    const law = invariant({
      id: 'promotion.only-minimal-world',
      given: fc.integer({ min: 0, max: 100 }),
      tiers: {
        postgres: {
          promote: 'minimal-counterexamples',
        },
      },
      run: value => value,
      must: ({ result }) => {
        if (result > 0) throw new Error('positive contradiction');
      },
    });
    const postgres = defineTier({
      name: 'postgres',
      execute: async input => {
        promoted.push(input.world);
        return input.execute();
      },
    });
    const results = await runLawTiers(law, {
      tiers: [defineTier({ name: 'pure', runs: 100 }), postgres],
      receipts: false,
      cache: false,
      seed: 99,
    });
    expect(results.map(result => result.status)).toEqual([
      'failed',
      'failed',
    ]);
    expect(promoted).toEqual([1]);
  });
});

describe('observations, diagnostics, and receipts', () => {
  it('canonicalises semantic truth without incidental fields', async () => {
    const observe = canonical({
      sort: ['missing'],
      omit: ['traceId', 'nested.generatedAt'],
    });
    const value = await observe(
      {
        status: 'RED',
        missing: ['b', 'a'],
        traceId: 'random',
        nested: {
          generatedAt: 'later',
          stable: true,
        },
      },
      {} as never,
    );
    expect(value).toEqual({
      missing: ['a', 'b'],
      nested: { stable: true },
      status: 'RED',
    });
    expect(
      semanticDiff(
        { status: 'RED', missing: ['a'] },
        { status: 'GREEN', missing: [] },
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'status',
          kind: 'changed',
        }),
      ]),
    );
  });

  it('redacts secrets recursively and writes a complete finding packet', async () => {
    const privateToken = 'private-token';
    const privatePassword = 'private-password';
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-receipt-'),
    );
    const store = new ReceiptStore({
      directory,
      redact: ['world.token', '**.password'],
    });
    const law = invariant({
      id: 'security.failure-is-receipted',
      description: 'Security mutation is auditable.',
      given: {
        token: privateToken,
        user: { password: privatePassword },
      },
      run: world => world,
      must: () => {
        throw new Error(
          `missing audit for ${privateToken} and ${privatePassword}`,
        );
      },
    });
    const result = await runLaw(law, {
      runs: 1,
      receipts: store,
      cache: false,
      seed: 9,
    });
    expect(result.status).toBe('failed');
    expect(
      redact(
        {
          nested: {
            password: 'secret',
            APIKey: 'private-key',
          },
        },
        ['**.password', '**.apikey'],
      ),
    ).toEqual({
      nested: {
        password: '[REDACTED]',
        APIKey: '[REDACTED]',
      },
    });
    expect(result.finding?.receipt.world).toEqual({
      token: '[REDACTED]',
      user: { password: '[REDACTED]' },
    });
    expect(
      result.finding?.receipt.shrink.initial?.world,
    ).toEqual({
      token: '[REDACTED]',
      user: { password: '[REDACTED]' },
    });
    expect(result.finding?.receipt.shrink.final.world).toEqual({
      token: '[REDACTED]',
      user: { password: '[REDACTED]' },
    });

    const files = await readdir(result.finding!.directory!);
    expect(files.sort()).toEqual([
      'evidence-manifest.json',
      'finding.md',
      'history.json',
      'observations.json',
      'receipt.json',
      'replay.sh',
      'world.json',
    ]);
    const markdown = await readFile(
      join(result.finding!.directory!, 'finding.md'),
      'utf8',
    );
    expect(markdown).toContain('Security mutation is auditable.');
    expect(markdown).toContain('npx rulereplay replay');
    for (const file of files) {
      const body = await readFile(
        join(result.finding!.directory!, file),
        'utf8',
      );
      expect(body).not.toContain(privateToken);
      expect(body).not.toContain(privatePassword);
    }
    expect(markdown).toContain(
      'missing audit for [REDACTED] and [REDACTED]',
    );
  });

  it('does not publish a finding when durable receipt validation fails', async () => {
    const law = invariant({
      id: 'receipts.failed-publication-stays-private',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('receipt source contradiction');
      },
    });
    const result = await runLaw(law, {
      runs: 1,
      receipts: false,
      cache: false,
      seed: 10,
    });
    const receipt = result.finding?.receipt;
    if (!receipt) {
      throw new Error(
        'The failing law did not produce a source receipt.',
      );
    }
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-failed-receipt-'),
    );
    const store = new ReceiptStore({ directory });

    await expect(
      store.write({
        ...receipt,
        world: Promise.resolve('unsupported world'),
      }),
    ).rejects.toThrow(/unsupported object type/);
    expect(await readdir(directory)).toEqual([]);
  });

  it('scrubs sensitive values from alternate runtime string carriers', () => {
    const secret = 'carrier-secret-7a91f0';
    const numericSecret = 987_654_321n;
    const redacted = redact(
      {
        world: {
          token: secret,
          numericSecret,
        },
        diagnostics: {
          [secret]: 'object-key',
          pattern: new RegExp(secret, 'i'),
          symbolic: Symbol(secret),
          executable: Function(
            `return ${JSON.stringify(secret)}`,
          ),
          repeatedNumber: numericSecret,
          error: new TypeError(`failed for ${secret}`),
        },
      },
      ['world.token', 'world.numericSecret'],
    );
    const persisted = stableStringify(redacted);

    expect(persisted).not.toContain(secret);
    expect(persisted).not.toContain(String(numericSecret));
    expect(
      Object.keys(redacted.diagnostics),
    ).toContain('[REDACTED]');
    expect(redacted.diagnostics.error).toBeInstanceOf(TypeError);
  });

  it('preserves typed-view geometry and backing-buffer aliases during redaction', () => {
    const buffer =
      Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    const redacted = redact(
      {
        buffer,
        bytes: new Uint8Array(buffer, 2, 4),
        view: new DataView(buffer, 1, 6),
      },
      [],
    );

    expect(redacted.bytes.byteOffset).toBe(2);
    expect(redacted.bytes.byteLength).toBe(4);
    expect(redacted.view.byteOffset).toBe(1);
    expect(redacted.view.byteLength).toBe(6);
    expect(redacted.bytes.buffer).toBe(redacted.buffer);
    expect(redacted.view.buffer).toBe(redacted.buffer);
    redacted.view.setUint8(1, 99);
    expect(new Uint8Array(redacted.buffer)[2]).toBe(99);
  });

  it('rejects unsupported enumerable properties during redaction without invoking getters', () => {
    const extendedArray = Object.assign([], {
      metadata: 'meaningful',
    });
    const extendedDate = Object.assign(
      new Date('2026-07-27T00:00:00.000Z'),
      { metadata: 'meaningful' },
    );
    const symbolObject = {
      [Symbol('metadata')]: 'meaningful',
    };
    let getterCalls = 0;
    const accessor = {};
    Object.defineProperty(accessor, 'value', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'meaningful';
      },
    });

    for (const unsupported of [
      extendedArray,
      extendedDate,
      symbolObject,
      accessor,
    ]) {
      expect(() => redact(unsupported, [])).toThrow();
    }
    expect(getterCalls).toBe(0);
  });

  it('keeps redaction and receipt serialization on the same object boundary', () => {
    class CustomValue {
      constructor(readonly value: number) {}
    }
    class ProductArray extends Array {}
    class ProductBytes extends Uint8Array {}
    class ProductDate extends Date {}
    class ProductError extends Error {}
    class ProductMap extends Map {}

    const unsupported = [
      new URL('https://short.example/a'),
      new WeakMap(),
      Promise.resolve('done'),
      new CustomValue(1),
      new ProductArray(),
      new ProductBytes(4),
      new ProductDate('2026-07-27T00:00:00.000Z'),
      new ProductError('product failure'),
      new ProductMap(),
    ];

    for (const value of unsupported) {
      expect(() => stableStringify(value)).toThrow();
      expect(() => redact(value, [])).toThrow();
    }

    let constructorGetterCalls = 0;
    const prototype = Object.create(null) as object;
    Object.defineProperty(prototype, 'constructor', {
      configurable: true,
      get() {
        constructorGetterCalls += 1;
        return CustomValue;
      },
    });
    const deceptive = Object.create(prototype) as object;

    expect(() => stableStringify(deceptive)).toThrow(
      /unsupported object type "unknown"/,
    );
    expect(() => redact(deceptive, [])).toThrow(
      /unsupported object type "unknown"/,
    );
    expect(constructorGetterCalls).toBe(0);
  });

  it('allocates unique receipt ids under concurrent failures', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-concurrent-receipts-'),
    );
    const store = new ReceiptStore({ directory });
    const laws = Array.from({ length: 12 }, (_, index) =>
      invariant({
        id: `receipts.concurrent-failure-${index}`,
        given: index,
        run: value => value,
        must: () => {
          throw new Error('concurrent contradiction');
        },
      }),
    );
    const results = await Promise.all(
      laws.map(law =>
        runLaw(law, {
          runs: 1,
          seed: 1,
          cache: false,
          receipts: store,
        }),
      ),
    );
    const ids = results.map(
      result => result.finding?.receipt.id,
    );
    expect(new Set(ids).size).toBe(12);
    expect(await readdir(directory)).toHaveLength(12);
  });

  it('serializes typed values without semantic collisions and revives their graph', () => {
    const instant = '2026-07-26T00:00:00.000Z';
    const distinctPairs: readonly [unknown, unknown][] = [
      [undefined, '[undefined]'],
      [Number.NaN, '[NaN]'],
      [-0, 0],
      [1n, '1n'],
      [new Date(instant), instant],
      [/short-link/gi, '/short-link/gi'],
      [new Map([['slug', 'alpha']]), [['slug', 'alpha']]],
      [new Set(['alpha']), ['alpha']],
    ];
    for (const [left, right] of distinctPairs) {
      expect(stableStringify(left)).not.toBe(
        stableStringify(right),
      );
      expect(contentHash(left)).not.toBe(contentHash(right));
    }

    const left = new Set([{ id: 'beta' }, { id: 'alpha' }]);
    const right = new Set([{ id: 'alpha' }, { id: 'beta' }]);
    expect(stableStringify(left)).toBe(stableStringify(right));

    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    const reserved = {
      $rulereplay: ['undefined'],
      typed: {
        timestamp: new Date(instant),
        aliases: new Map([['primary', 'short.example']]),
        tags: new Set(['redirect']),
        pattern: /^short-[a-z]+$/gi,
        count: 42n,
        optional: undefined,
      },
      cyclic,
    };
    const revived = stableParse<typeof reserved>(
      stableStringify(reserved),
    );
    expect(revived.$rulereplay).toEqual(['undefined']);
    expect(revived.typed.timestamp).toEqual(
      new Date(instant),
    );
    expect(revived.typed.aliases).toEqual(
      new Map([['primary', 'short.example']]),
    );
    expect(revived.typed.tags).toEqual(new Set(['redirect']));
    expect(revived.typed.pattern).toEqual(/^short-[a-z]+$/gi);
    expect(revived.typed.count).toBe(42n);
    expect(Object.hasOwn(revived.typed, 'optional')).toBe(true);
    expect(revived.typed.optional).toBeUndefined();
    expect(revived.cyclic[0]).toBe(revived.cyclic);
  });

  it('canonicalises dual-anchored unordered graphs independently of insertion order', () => {
    const setGraph = (reverse: boolean) => {
      const first = { id: 'same' };
      const second = { id: 'same' };
      return {
        values: new Set(
          reverse ? [second, first] : [first, second],
        ),
        zFirst: first,
        zSecond: second,
      };
    };
    const mapGraph = (reverse: boolean) => {
      const first = { id: 'same' };
      const second = { id: 'same' };
      const entries: Array<[object, string]> = [
        [first, 'value'],
        [second, 'value'],
      ];
      return {
        values: new Map(
          reverse ? [...entries].reverse() : entries,
        ),
        zFirst: first,
        zSecond: second,
      };
    };

    expect(stableStringify(setGraph(false))).toBe(
      stableStringify(setGraph(true)),
    );
    expect(stableStringify(mapGraph(false))).toBe(
      stableStringify(mapGraph(true)),
    );
  });

  it('round-trips structured errors and rejects unsupported runtime objects', () => {
    const failure = new TypeError('outer failure', {
      cause: new RangeError('inner failure'),
    }) as TypeError & { details: { attempt: number } };
    failure.details = { attempt: 2 };
    const revived = stableParse<{ failure: TypeError }>(
      stableStringify({ failure }),
    );

    expect(revived.failure).toBeInstanceOf(TypeError);
    expect(revived.failure.message).toBe('outer failure');
    expect(revived.failure.cause).toBeInstanceOf(RangeError);
    expect((revived.failure.cause as Error).message).toBe(
      'inner failure',
    );
    expect(
      (revived.failure as typeof failure).details,
    ).toEqual({ attempt: 2 });

    class CustomValue {
      constructor(readonly value: number) {}
    }
    for (const unsupported of [
      new URL('https://short.example/a'),
      new WeakMap(),
      Promise.resolve('done'),
      new CustomValue(1),
    ]) {
      expect(() => stableStringify(unsupported)).toThrow(
        /unsupported object type/,
      );
    }
    expect(() =>
      stableStringify(function executable() {
        return 'value';
      }),
    ).toThrow(/callable values/);
    expect(() =>
      stableStringify(Symbol('local')),
    ).toThrow(/local Symbol/);
    expect(
      stableParse(stableStringify(Symbol.for('rulereplay-global'))),
    ).toBe(Symbol.for('rulereplay-global'));

    class ProductDate extends Date {}
    class ProductMap extends Map {}
    class ProductArray extends Array {}
    class ProductError extends Error {}
    for (const subclass of [
      new ProductDate('2026-07-27T00:00:00.000Z'),
      new ProductMap(),
      new ProductArray(),
      new ProductError('product failure'),
    ]) {
      expect(() => stableStringify(subclass)).toThrow(
        /subclasses of/,
      );
    }

    const resizable = new ArrayBuffer(4, {
      maxByteLength: 8,
    });
    if (resizable.resizable) {
      expect(() => stableStringify(resizable)).toThrow(
        /resizable ArrayBuffer/,
      );
    }
  });

  it('preserves typed-view geometry and shared backing buffers', () => {
    const buffer =
      Uint8Array.from([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]).buffer;
    const revived = stableParse<{
      buffer: ArrayBuffer;
      words: Uint16Array;
      window: DataView;
    }>(
      stableStringify({
        buffer,
        words: new Uint16Array(buffer, 2, 3),
        window: new DataView(buffer, 1, 7),
      }),
    );

    expect(revived.words.byteOffset).toBe(2);
    expect(revived.words.byteLength).toBe(6);
    expect(revived.window.byteOffset).toBe(1);
    expect(revived.window.byteLength).toBe(7);
    expect(revived.words.buffer).toBe(revived.buffer);
    expect(revived.window.buffer).toBe(revived.buffer);
    revived.window.setUint8(1, 99);
    expect(new Uint8Array(revived.buffer)[2]).toBe(99);
  });

  it('rejects enumerable properties that the codec cannot preserve', () => {
    const extendedArray = Object.assign([], {
      metadata: 'meaningful',
    });
    const extendedDate = Object.assign(
      new Date('2026-07-27T00:00:00.000Z'),
      { metadata: 'meaningful' },
    );
    const symbolObject = {
      ordinary: true,
      [Symbol('metadata')]: 'meaningful',
    };
    let getterCalls = 0;
    const accessor = {};
    Object.defineProperty(accessor, 'value', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'meaningful';
      },
    });

    for (const unsupported of [
      extendedArray,
      extendedDate,
      symbolObject,
      accessor,
    ]) {
      expect(() => stableStringify(unsupported)).toThrow();
    }
    expect(getterCalls).toBe(0);
  });

  it('rejects duplicate decoded Map keys and Set members', () => {
    const duplicateMap = JSON.stringify({
      $rulereplay: [
        'map',
        null,
        [
          ['slug', 'first'],
          ['slug', 'second'],
        ],
      ],
    });
    const duplicateSet = JSON.stringify({
      $rulereplay: ['set', null, ['slug', 'slug']],
    });

    expect(() => stableParse(duplicateMap)).toThrow(
      /Duplicate RuleReplay map key/,
    );
    expect(() => stableParse(duplicateSet)).toThrow(
      /Duplicate RuleReplay set member/,
    );
  });
});

describe('concurrency probes', () => {
  it('rejects waiters instead of silently opening a timed-out barrier', async () => {
    const barrier = new ConcurrencyBarrier(2, {
      timeoutMs: 10,
      name: 'approval race barrier',
    });
    await expect(barrier.arrive()).rejects.toThrow(
      /approval race barrier timed out/,
    );
  });

  it('rejects invalid barrier timeouts and run concurrency', async () => {
    expect(
      () => new ConcurrencyBarrier(2, { timeoutMs: 0 }),
    ).toThrow(/positive integer/);
    await expect(
      runLaws([], { concurrency: Number.NaN }),
    ).rejects.toThrow(/positive integer/);
  });
});

describe('receipt replay integrity', () => {
  it('migrates a v1 fixture without inventing missing shrink history and replays it', async () => {
    const path = fileURLToPath(
      new URL('./fixtures/receipt-v1.json', import.meta.url),
    );
    const receipt = await readReceipt(path);

    expect(receipt.receiptVersion).toBe(4);
    expect(receipt.shrink).toEqual({
      source: 'legacy-v1',
      complete: false,
      seed: 20260725,
      path: '0:1:0:0',
      count: 3,
      durationMs: null,
      initial: null,
      accepted: [],
      final: {
        index: 3,
        path: '0:1:0:0',
        world: 1,
      },
    });

    const law = invariant({
      id: 'legacy.only-zero-is-allowed',
      given: 0,
      run: value => value,
      must: ({ result }) => {
        if (result !== 0) throw new Error('non-zero');
      },
    });
    const replayed = await replayLaw(law, receipt, {
      cache: false,
      receipts: false,
    });
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toBe(1);
  });

  it('migrates a v2 fixture without changing its complete shrink provenance', async () => {
    const path = fileURLToPath(
      new URL('./fixtures/receipt-v2.json', import.meta.url),
    );
    const source = JSON.parse(
      await readFile(path, 'utf8'),
    ) as Record<string, unknown>;
    const receipt = await readReceipt(path);

    expect(source.receiptVersion).toBe(2);
    expect(receipt.receiptVersion).toBe(4);
    expect(receipt.shrink).toEqual(source.shrink);
    expect(receipt.history).toEqual([
      {
        $rulereplay: ['undefined'],
      },
    ]);

    const law = invariant({
      id: 'legacy.only-zero-is-allowed',
      given: 0,
      run: value => value,
      must: ({ result }) => {
        if (result !== 0) throw new Error('non-zero');
      },
    });
    const replayed = await replayLaw(law, receipt, {
      cache: false,
      receipts: false,
    });
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toBe(1);
  });

  it('migrates a v3 fixture while marking newly structured evidence unavailable', async () => {
    const path = fileURLToPath(
      new URL('./fixtures/receipt-v3.json', import.meta.url),
    );
    const receipt = await readReceipt(path);

    expect(receipt.receiptVersion).toBe(4);
    expect(receipt.evidence.failureIdentity).toBeUndefined();
    expect(receipt.evidence.shrink).toEqual({
      attempted: null,
      accepted: 3,
      rejectedDifferentFailure: null,
      attempts: [],
    });
    expect(receipt.evidence.execution).toEqual(
      expect.objectContaining({
        requestedRuns: null,
        executedCases: null,
        successfulCases: null,
        caseIndex: null,
      }),
    );
    expect(receipt.evidence.sourceLocations).toEqual([]);

    const law = invariant({
      id: 'legacy.only-zero-is-allowed',
      given: 0,
      run: value => value,
      must: ({ result }) => {
        if (result !== 0) throw new Error('non-zero');
      },
    });
    const replayed = await replayLaw(law, receipt, {
      cache: false,
      receipts: false,
    });
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.world).toBe(1);
  });

  it('fails closed for unknown future and malformed current receipts', async () => {
    const path = fileURLToPath(
      new URL('./fixtures/receipt-v1.json', import.meta.url),
    );
    const legacy = JSON.parse(
      await readFile(path, 'utf8'),
    ) as Record<string, unknown>;

    expect(() =>
      migrateReceipt({
        ...legacy,
        receiptVersion: 99,
      }),
    ).toThrow('Unsupported RuleReplay receipt version: 99');
    expect(() =>
      migrateReceipt({
        ...legacy,
        receiptVersion: 3,
      }),
    ).toThrow('Invalid RuleReplay receipt: shrink must be an object');
    const current = migrateReceipt(legacy);
    const { world: _world, ...withoutWorld } = current;
    expect(() => migrateReceipt(withoutWorld)).toThrow(
      'Invalid RuleReplay receipt: world is required',
    );
    expect(() =>
      migrateReceipt({
        ...current,
        unexpected: true,
      }),
    ).toThrow(/unexpected field "unexpected"/);
    expect(() =>
      migrateReceipt({
        ...current,
        history: [1],
      }),
    ).toThrow(/history\[0\] must be an object/);
    expect(() =>
      migrateReceipt({
        ...current,
        error: {
          ...current.error,
          unversionedDetail: true,
        },
      }),
    ).toThrow(/error contains unexpected field/);
    expect(() =>
      migrateReceipt({
        ...current,
        shrink: {
          ...current.shrink,
          unversionedDetail: true,
        },
      }),
    ).toThrow(/shrink contains unexpected field/);
  });

  it('persists and replays supported typed worlds without changing their types', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-typed-receipt-'),
    );
    const signature = (world: {
      timestamp: Date;
      aliases: Map<string, string>;
      tags: Set<string>;
      pattern: RegExp;
      count: bigint;
      optional?: undefined;
    }) => ({
      timestamp: world.timestamp instanceof Date,
      aliases: world.aliases instanceof Map,
      tags: world.tags instanceof Set,
      pattern: world.pattern instanceof RegExp,
      count: typeof world.count === 'bigint',
      optional:
        Object.hasOwn(world, 'optional') &&
        world.optional === undefined,
    });
    const law = invariant({
      id: 'replay.typed-world-is-durable',
      given: {
        timestamp: new Date('2026-07-26T00:00:00.000Z'),
        aliases: new Map([['primary', 'short.example']]),
        tags: new Set(['critical', 'redirect']),
        pattern: /^short-[a-z]+$/i,
        count: 42n,
        optional: undefined,
      },
      run: signature,
      must: () => {
        throw new Error('typed contradiction');
      },
    });
    const original = await runLaw(law, {
      runs: 1,
      seed: 61,
      cache: false,
      receipts: new ReceiptStore({ directory }),
    });
    const persisted = await readReceipt(
      join(original.finding!.directory!, 'receipt.json'),
    );
    expect(persisted.receiptVersion).toBe(4);
    expect(signature(persisted.world as never)).toEqual({
      timestamp: true,
      aliases: true,
      tags: true,
      pattern: true,
      count: true,
      optional: true,
    });

    const replayed = await replayLaw(law, persisted, {
      cache: false,
      receipts: false,
    });
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.observations).toEqual(
      persisted.observations,
    );
  });

  it('persists and replays structured Error worlds', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'rulereplay-error-receipt-'),
    );
    const signature = (world: { problem: TypeError }) => ({
      isTypeError: world.problem instanceof TypeError,
      message: world.problem.message,
      causeIsRangeError:
        world.problem.cause instanceof RangeError,
      causeMessage:
        world.problem.cause instanceof Error
          ? world.problem.cause.message
          : undefined,
    });
    const law = invariant({
      id: 'replay.error-world-is-durable',
      given: {
        problem: new TypeError('outer failure', {
          cause: new RangeError('inner failure'),
        }),
      },
      run: signature,
      must: () => {
        throw new Error('error-world contradiction');
      },
    });
    const original = await runLaw(law, {
      runs: 1,
      seed: 62,
      cache: false,
      receipts: new ReceiptStore({ directory }),
    });
    const persisted = await readReceipt(
      join(original.finding!.directory!, 'receipt.json'),
    );

    expect(signature(persisted.world as never)).toEqual({
      isTypeError: true,
      message: 'outer failure',
      causeIsRangeError: true,
      causeMessage: 'inner failure',
    });
    const replayed = await replayLaw(law, persisted, {
      cache: false,
      receipts: false,
    });
    expect(replayed.status).toBe('failed');
    expect(replayed.finding?.receipt.observations).toEqual(
      persisted.observations,
    );
  });

  it('refuses to replay a receipt against a different law', async () => {
    const source = invariant({
      id: 'replay.source-law',
      given: true,
      run: value => value,
      must: () => {
        throw new Error('source failure');
      },
    });
    const target = invariant({
      id: 'replay.target-law',
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const result = await runLaw(source, {
      runs: 1,
      seed: 1,
      cache: false,
      receipts: false,
    });
    await expect(
      replayLaw(target, result.finding!.receipt, {
        cache: false,
        receipts: false,
      }),
    ).rejects.toThrow(/belongs to invariant law "replay.source-law"/);
  });
});
