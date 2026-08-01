import {
  MemoryCache,
  clearRegistry,
  defineTier,
  invariant,
} from '@rulereplay/core';
import {
  lawTestName,
  resolveVitestTier,
  runRuleReplayLaw,
  selectLaws,
} from '@rulereplay/vitest';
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

describe('@rulereplay/vitest', () => {
  it('uses IDE-readable names and filters by product tags', () => {
    const critical = invariant({
      id: 'security.audit-exists',
      tags: ['critical'],
      given: true,
      run: value => value,
      must: () => undefined,
    });
    const routine = invariant({
      id: 'labels.are-readable',
      tags: ['routine'],
      given: true,
      run: value => value,
      must: () => undefined,
    });

    expect(lawTestName(critical)).toBe(
      'RuleReplay · invariant · security.audit-exists · pure',
    );
    expect(selectLaws([critical, routine], { tag: 'critical' })).toEqual([
      critical,
    ]);
  });

  it('attaches a machine-readable receipt and fails the Vitest case', async () => {
    const law = invariant({
      id: 'audit.required-on-success',
      given: { mutation: 'complete' },
      run: value => value,
      must: () => {
        throw new Error('audit absent');
      },
    });
    const annotate = vi.fn(async () => ({}) as never);

    await expect(
      runRuleReplayLaw(
        law,
        { annotate: annotate as never },
        {
          receipts: false,
          cache: false,
          runs: 1,
          seed: 2,
        },
      ),
    ).rejects.toThrow(
      /npx rulereplay open RULEREPLAY-/,
    );
    expect(annotate).toHaveBeenCalledWith(
      expect.stringContaining('RuleReplay finding'),
      'rulereplay-finding',
      expect.objectContaining({
        contentType: 'application/json',
      }),
    );
    expect(annotate).toHaveBeenCalledWith(
      expect.stringContaining(
        'RuleReplay visual report',
      ),
      'rulereplay-report',
      expect.objectContaining({
        contentType: 'text/html',
        body: expect.stringContaining(
          '<!doctype html>',
        ),
      }),
    );
  });

  it('fails closed instead of relabelling pure execution as a realistic tier', async () => {
    process.env.RULEREPLAY_TIER = 'postgres';
    try {
      expect(() => resolveVitestTier()).toThrow(
        /refuses to relabel a pure run/,
      );
    } finally {
      delete process.env.RULEREPLAY_TIER;
    }
  });

  it('resolves an explicitly configured model tier', async () => {
    const law = invariant({
      id: 'model.configured-tier-runs',
      given: 1,
      run: value => value,
      must: () => undefined,
    });
    const executed: string[] = [];
    const annotate = vi.fn(async () => ({}) as never);
    process.env.RULEREPLAY_TIER = 'model';
    try {
      const result = await runRuleReplayLaw(
        law,
        { annotate: annotate as never },
        {
          tiers: {
            model: defineTier({
              name: 'model',
              async execute(input) {
                executed.push(input.context.tier);
                return input.execute();
              },
            }),
          },
          runs: 1,
          seed: 1,
          receipts: false,
          cache: false,
        },
      );
      expect(result.status).toBe('passed');
      expect(executed).toEqual(['model']);
    } finally {
      delete process.env.RULEREPLAY_TIER;
    }
  });

  it('annotates cache hits for reporter accounting', async () => {
    const law = invariant({
      id: 'vitest.cache-hit-is-visible',
      behaviorFingerprint: 'vitest-cache-annotation:v1',
      given: 1,
      run: value => value,
      must: () => undefined,
    });
    const cache = new MemoryCache();
    const annotate = vi.fn(async () => ({}) as never);
    const options = {
      runs: 1,
      seed: 4,
      receipts: false as const,
      cache,
    };
    await runRuleReplayLaw(
      law,
      { annotate: annotate as never },
      options,
    );
    await runRuleReplayLaw(
      law,
      { annotate: annotate as never },
      options,
    );
    expect(annotate).toHaveBeenCalledWith(
      expect.stringContaining('cache hit'),
      'rulereplay-cache',
    );
  });
});
