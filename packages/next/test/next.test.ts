import * as fc from 'fast-check';
import {
  agree,
  clearRegistry,
  invariant,
  parity,
  pure,
  runLaw,
  runLawTiers,
} from '@rulereplay/core';
import {
  jsonRequest,
  multipartRequest,
  nextRoute,
  nextRouteTier,
  observeNextResponse,
  routeRequest,
} from '@rulereplay/next';
import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

beforeEach(() => {
  clearRegistry();
});

describe('@rulereplay/next', () => {
  it('constructs JSON requests with headers and cookies', async () => {
    const request = routeRequest('http://localhost/api/submit', {
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      cookies: { session: 'abc 123' },
      json: { requirementId: 'custom-01' },
    });
    expect(request.headers.get('authorization')).toBe(
      'Bearer token',
    );
    expect(request.headers.get('cookie')).toBe('session=abc%20123');
    expect(await request.json()).toEqual({
      requirementId: 'custom-01',
    });
  });

  it('executes an App Router handler with dynamic params', async () => {
    const route = nextRoute({
      name: 'supplier-submit-route',
      request: (world: {
        token: string;
        supplierId: string;
        payload: unknown;
      }) =>
        jsonRequest(
          'http://localhost/api/supplier/submit',
          world.payload,
          {
            headers: {
              authorization: `Bearer ${world.token}`,
            },
          },
        ),
      params: (world: {
        supplierId: string;
      }) => ({
        supplierId: world.supplierId,
      }),
      async handler(request, { params }) {
        const routeParams = await params;
        return Response.json(
          {
            supplierId: routeParams.supplierId,
            payload: await request.json(),
            authorised:
              request.headers.get('authorization') ===
              'Bearer secret',
          },
          { status: 201 },
        );
      },
    });
    const law = parity({
      id: 'route.preserves-domain-submission',
      given: {
        token: 'secret',
        supplierId: 'supplier-1',
        payload: { requirementId: 'custom-01' },
      },
      authorities: {
        domain: world => ({
          status: 201,
          ok: true,
          redirected: false,
          headers: {
            'content-type': 'application/json',
          },
          body: {
            supplierId: world.supplierId,
            payload: world.payload,
            authorised: true,
          },
        }),
        route,
      },
      must: agree(),
    });
    const result = await runLaw(law, {
      runs: 1,
      seed: 2,
      receipts: false,
      cache: false,
    });
    expect(
      result.status,
      result.finding?.receipt.error.message,
    ).toBe('passed');
  });

  it('supports multipart bodies and stable response observations', async () => {
    const request = multipartRequest(
      'http://localhost/upload',
      {
        label: 'certificate',
        tags: ['current', 'approved'],
        file: new Blob(['proof'], { type: 'text/plain' }),
      },
    );
    const form = await request.formData();
    expect(form.getAll('tags')).toEqual(['current', 'approved']);
    expect(await (form.get('file') as Blob).text()).toBe('proof');

    const observation = await observeNextResponse(
      Response.json(
        { status: 'RED', missing: ['custom-01'] },
        {
          status: 422,
          headers: { 'x-trace': 'trace' },
        },
      ),
    );
    expect(observation).toEqual({
      status: 422,
      ok: false,
      redirected: false,
      headers: {
        'content-type': 'application/json',
        'x-trace': 'trace',
      },
      body: {
        status: 'RED',
        missing: ['custom-01'],
      },
    });
  });

  it('preserves repeated form fields and rejects bodies on GET requests', async () => {
    const request = routeRequest(
      'http://localhost/filter',
      {
        form: {
          status: ['OPEN', 'OVERDUE'],
          owner: 'buyer-1',
        },
      },
    );
    const form = new URLSearchParams(await request.text());
    expect(form.getAll('status')).toEqual([
      'OPEN',
      'OVERDUE',
    ]);
    expect(form.get('owner')).toBe('buyer-1');
    expect(() =>
      routeRequest('http://localhost/invalid', {
        method: 'GET',
        json: { invalid: true },
      }),
    ).toThrow(/GET route request cannot include a body/);
  });

  it('awaits waitUntil work and surfaces background failures', async () => {
    const completed: string[] = [];
    const successful = nextRoute({
      name: 'route-with-background-audit',
      request: routeRequest('http://localhost/mutate', {
        method: 'POST',
      }),
      async handler(_request, context) {
        context.waitUntil?.(
          Promise.resolve().then(() => {
            completed.push('audit');
          }),
        );
        return Response.json({ ok: true });
      },
    });
    await successful.run(
      true,
      {
        lawId: 'route.wait-until',
        tier: 'route',
        run: 0,
        seed: 1,
        probe: {
          async hit() {},
        },
      },
    );
    expect(completed).toEqual(['audit']);

    const failing = nextRoute({
      name: 'route-with-failed-background-work',
      request: routeRequest('http://localhost/mutate', {
        method: 'POST',
      }),
      handler(_request, context) {
        context.waitUntil?.(
          Promise.reject(new Error('audit persistence failed')),
        );
        return Response.json({ ok: true });
      },
    });
    await expect(
      failing.run(
        true,
        {
          lawId: 'route.failed-wait-until',
          tier: 'route',
          run: 0,
          seed: 1,
          probe: {
            async hit() {},
          },
        },
      ),
    ).rejects.toThrow(/waitUntil work failed/);
  });

  it('refuses authoritative route proof when no route boundary executes', async () => {
    const law = invariant({
      id: 'route.requires-real-adapter-boundary',
      given: 2,
      run: value => value * 2,
      must: ({ result }) => {
        expect(result).toBe(4);
      },
    });

    const result = await runLaw(law, {
      tier: nextRouteTier(),
      runs: 1,
      seed: 3,
      receipts: false,
      cache: false,
    });

    expect(result.status).toBe('failed');
    expect(result.finding?.receipt.error.message).toContain(
      'did not execute a Next.js route handler or server action',
    );
  });

  it('promotes the minimal pure contradiction through a real route handler', async () => {
    const handledValues: number[] = [];
    const route = nextRoute<number, Record<string, never>>({
      name: 'minimal-counterexample-route',
      request: world =>
        jsonRequest('http://localhost/api/value', {
          value: world,
        }),
      async handler(request) {
        const payload: unknown = await request.json();
        if (
          payload === null ||
          typeof payload !== 'object'
        ) {
          throw new TypeError(
            'The route requires an object payload.',
          );
        }
        const value = Reflect.get(payload, 'value');
        if (typeof value !== 'number') {
          throw new TypeError(
            'The route requires a numeric value.',
          );
        }
        handledValues.push(value);
        return Response.json({ value });
      },
    });
    const law = invariant({
      id: 'route.promotes-minimal-counterexample',
      given: fc.integer({ min: 0, max: 100 }),
      tiers: {
        route: {
          promote: 'minimal-counterexamples',
        },
      },
      async run(world, context) {
        if (context.tier === 'pure') return world;
        const response = await route.run(world, context);
        const observation = await observeNextResponse<{
          value: number;
        }>(response);
        return observation.body.value;
      },
      must: ({ result }) => {
        if (result !== 0) {
          throw new Error('The value must remain zero.');
        }
      },
    });

    const results = await runLawTiers(law, {
      tiers: [
        pure({ runs: 100 }),
        nextRouteTier(),
      ],
      seed: 99,
      receipts: false,
      cache: false,
    });

    expect(
      results.map(result => ({
        tier: result.tier,
        status: result.status,
        world: result.finding?.receipt.world,
      })),
    ).toEqual([
      { tier: 'pure', status: 'failed', world: 1 },
      { tier: 'route', status: 'failed', world: 1 },
    ]);
    expect(handledValues).toEqual([1]);
  });
});
