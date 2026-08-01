import * as fc from 'fast-check';
import {
  agree,
  clearRegistry,
  invariant,
  parity,
  runLaw,
} from '@rulereplay/core';
import {
  XStateCoverageTracker,
  executeXStatePath,
  fromMachine,
  pathsFromMachine,
  runtimePathAuthority,
  xstateModelAuthority,
  xstateTier,
} from '@rulereplay/xstate';
import type {
  RuntimePathExecution,
  XStateExecution,
  XStatePath,
} from '@rulereplay/xstate';
import {
  assign,
  setup,
} from 'xstate';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

type RemediationEvent =
  | { type: 'START' }
  | { type: 'FINISH' }
  | { type: 'RESET' };

const remediationMachine = setup({
  types: {
    context: {} as {
      allowed: boolean;
      attempts: number;
    },
    events: {} as RemediationEvent,
  },
  guards: {
    hasPermission: ({ context }) => context.allowed,
  },
  actions: {
    countAttempt: assign({
      attempts: ({ context }) => context.attempts + 1,
    }),
  },
}).createMachine({
  id: 'remediation',
  initial: 'idle',
  context: {
    allowed: true,
    attempts: 0,
  },
  states: {
    idle: {
      on: {
        START: [
          {
            guard: 'hasPermission',
            target: 'reviewing',
            actions: 'countAttempt',
          },
          {
            target: 'blocked',
          },
        ],
      },
    },
    reviewing: {
      on: {
        FINISH: 'done',
        RESET: 'idle',
      },
    },
    blocked: {},
    done: {
      type: 'final',
    },
  },
});

const donePath = (): XStatePath<RemediationEvent> => {
  const path = pathsFromMachine(remediationMachine, {
    maxSteps: 3,
  }).find(candidate => candidate.final.value === 'done');
  if (!path) throw new Error('done path not generated');
  return path;
};

beforeEach(() => {
  clearRegistry();
});

describe('XState v5 path generation', () => {
  it('generates bounded, serializable shortest paths', () => {
    const paths = pathsFromMachine(remediationMachine, {
      maxSteps: 2,
    });
    expect(
      paths.map(path => path.final.value),
    ).toEqual(
      expect.arrayContaining(['idle', 'reviewing', 'done']),
    );
    expect(
      paths.some(
        path =>
          path.final.value === 'idle' &&
          (
            path.final.context as {
              attempts: number;
            }
          ).attempts === 1,
      ),
    ).toBe(true);
    expect(donePath().events.map(event => event.type)).toEqual([
      'START',
      'FINISH',
    ]);
    expect(() =>
      structuredClone(donePath()),
    ).not.toThrow();
  });

  it('exposes generated paths as a fast-check arbitrary', () => {
    const samples = fc.sample(
      fromMachine(remediationMachine, {
        maxSteps: 2,
      }),
      {
        seed: 42,
        numRuns: 10,
      },
    );
    expect(samples).toHaveLength(10);
    expect(
      samples.every(path => path.events.length <= 2),
    ).toBe(true);
  });
});

describe('model execution and coverage', () => {
  it('executes a path and records selected guards, actions, and states', async () => {
    const execution = await executeXStatePath(
      remediationMachine,
      donePath(),
    );
    expect(execution.final.value).toBe('done');
    expect(execution.final.context).toEqual({
      allowed: true,
      attempts: 1,
    });
    expect(execution.coverage.guards).toContain('hasPermission');
    expect(execution.coverage.actions).toContain('countAttempt');
    expect(
      execution.coverage.states,
    ).toEqual(
      expect.arrayContaining([
        'remediation.idle',
        'remediation.reviewing',
        'remediation.done',
      ]),
    );
  });

  it('reports missing states and transitions deterministically', async () => {
    const tracker = new XStateCoverageTracker(
      remediationMachine,
    );
    tracker.record(
      await executeXStatePath(remediationMachine, donePath()),
    );
    const report = tracker.report();
    expect(report.states.missingIds).toContain(
      'remediation.blocked',
    );
    expect(report.states.covered).toBe(3);
    expect(report.transitions.covered).toBeGreaterThan(0);
  });
});

describe('model/runtime parity', () => {
  it('refuses model-tier proof when no XState boundary executes', async () => {
    const law = invariant({
      id: 'model.requires-real-adapter-boundary',
      given: 2,
      run: value => value * 2,
      must: ({ result }) => {
        expect(result).toBe(4);
      },
    });
    const result = await runLaw(law, {
      tier: xstateTier({ runs: 1 }),
      runs: 1,
      seed: 3,
      cache: false,
      receipts: false,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'did not execute an XState model or runtime path',
    );
  });

  it('accepts direct XState path execution as model-tier evidence', async () => {
    const path = donePath();
    const law = invariant({
      id: 'model.direct-path-is-real-evidence',
      given: path,
      run: world =>
        executeXStatePath(remediationMachine, world),
      must: ({ result }) => {
        expect(result.final.value).toBe('done');
      },
    });
    const result = await runLaw(law, {
      tier: xstateTier({ runs: 1 }),
      runs: 1,
      seed: 4,
      cache: false,
      receipts: false,
    });

    expect(
      result.status,
      result.finding?.receipt.error.message,
    ).toBe('passed');
  });

  it('maps model events to an independent runtime authority', async () => {
    const path = donePath();
    type Runtime = {
      value: 'idle' | 'reviewing' | 'done';
      attempts: number;
    };
    const model = xstateModelAuthority({
      machine: remediationMachine,
      path: (world: { path: typeof path }) => world.path,
    });
    const runtime = runtimePathAuthority<
      { path: typeof path },
      RemediationEvent,
      Runtime,
      void,
      {
        value: Runtime['value'];
        context: {
          allowed: boolean;
          attempts: number;
        };
      }
    >({
      path: world => world.path,
      create: () => ({
        value: 'idle',
        attempts: 0,
      }),
      actions: {
        START(state) {
          state.value = 'reviewing';
          state.attempts += 1;
        },
        FINISH(state) {
          state.value = 'done';
        },
        RESET(state) {
          state.value = 'idle';
        },
      },
      observe: state => ({
        value: state.value,
        context: {
          allowed: true,
          attempts: state.attempts,
        },
      }),
    });
    type Result =
      | XStateExecution<RemediationEvent>
      | RuntimePathExecution<
          RemediationEvent,
          void,
          {
            value: Runtime['value'];
            context: {
              allowed: boolean;
              attempts: number;
            };
          }
        >;
    const law = parity({
      id: 'remediation.runtime-preserves-model-meaning',
      given: { path },
      authorities: {
        model,
        runtime,
      },
      observe: (result: Result) => ({
        value: result.final.value,
        context: result.final.context,
      }),
      must: agree(),
    });
    const result = await runLaw(law, {
      tier: xstateTier({ runs: 1 }),
      runs: 1,
      seed: 4,
      cache: false,
      receipts: false,
    });
    expect(
      result.status,
      result.finding?.receipt.error.message,
    ).toBe('passed');
  });

  it('fails closed when a runtime event has no action mapping', async () => {
    const path = donePath();
    const runtime = runtimePathAuthority({
      path: () => path,
      create: () => ({}),
      actions: {},
      observe: () => ({}),
    });
    const law = parity({
      id: 'remediation.unmapped-runtime-action-fails',
      given: { path },
      authorities: {
        model: xstateModelAuthority({
          machine: remediationMachine,
          path: world => world.path,
        }),
        runtime,
      },
      must: agree(),
    });
    const result = await runLaw(law, {
      tier: xstateTier({ runs: 1 }),
      runs: 1,
      seed: 5,
      cache: false,
      receipts: false,
    });
    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'no action mapping',
    );
  });
});
