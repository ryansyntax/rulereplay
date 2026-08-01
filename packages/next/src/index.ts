import { AsyncLocalStorage } from 'node:async_hooks';
import {
  RuleReplayConfigurationError,
  authority,
  defineTier,
} from '@rulereplay/core';
import type {
  Authority,
  Awaitable,
  LawCaseResult,
  RunContext,
  Tier,
} from '@rulereplay/core';

interface RouteTierEvidence {
  routeHandlers: number;
  serverActions: number;
}

const routeTierStorage =
  new AsyncLocalStorage<RouteTierEvidence>();

const recordRouteBoundary = (
  boundary: 'route-handler' | 'server-action',
): void => {
  const evidence = routeTierStorage.getStore();
  if (!evidence) return;
  if (boundary === 'route-handler') {
    evidence.routeHandlers += 1;
  } else {
    evidence.serverActions += 1;
  }
};

export interface AppRouteContext<
  TParams extends Record<string, string | string[]> =
    Record<string, string | string[]>,
> {
  params: Promise<TParams>;
  waitUntil?: (promise: Promise<unknown>) => void;
  [key: string]: unknown;
}

export type AppRouteHandler<
  TParams extends Record<string, string | string[]> =
    Record<string, string | string[]>,
> = (
  request: Request,
  context: AppRouteContext<TParams>,
) => Awaitable<Response>;

export interface RouteRequestOptions {
  method?: string;
  headers?: HeadersInit;
  cookies?: Readonly<Record<string, string>>;
  json?: unknown;
  form?:
    | URLSearchParams
    | Readonly<
        Record<string, string | readonly string[]>
      >;
  multipart?: Readonly<
    Record<
      string,
      | string
      | Blob
      | readonly (string | Blob)[]
    >
  >;
  body?: BodyInit | null;
  signal?: AbortSignal;
}

const cookieHeader = (
  cookies: Readonly<Record<string, string>>,
): string =>
  Object.entries(cookies)
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
    )
    .join('; ');

const formBody = (
  form: Exclude<
    NonNullable<RouteRequestOptions['form']>,
    URLSearchParams
  >,
): URLSearchParams => {
  const output = new URLSearchParams();
  for (const [name, raw] of Object.entries(form)) {
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) output.append(name, value);
  }
  return output;
};

export const routeRequest = (
  url: string | URL,
  options: RouteRequestOptions = {},
): Request => {
  const headers = new Headers(options.headers);
  if (options.cookies) {
    const current = headers.get('cookie');
    const additional = cookieHeader(options.cookies);
    headers.set(
      'cookie',
      current ? `${current}; ${additional}` : additional,
    );
  }

  const bodies = [
    options.json !== undefined,
    options.form !== undefined,
    options.multipart !== undefined,
    options.body !== undefined,
  ].filter(Boolean).length;
  if (bodies > 1) {
    throw new TypeError(
      'A route request may use only one of json, form, multipart, or body.',
    );
  }

  let body = options.body;
  if (options.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.json);
  }
  if (options.form !== undefined) {
    headers.set(
      'content-type',
      'application/x-www-form-urlencoded;charset=UTF-8',
    );
    body =
      options.form instanceof URLSearchParams
        ? options.form
        : formBody(options.form);
  }
  if (options.multipart !== undefined) {
    const form = new FormData();
    for (const [name, raw] of Object.entries(options.multipart)) {
      const values = Array.isArray(raw) ? raw : [raw];
      for (const value of values) form.append(name, value);
    }
    body = form;
  }

  const method =
    options.method ??
    (body === undefined || body === null ? 'GET' : 'POST');
  if (
    body !== undefined &&
    body !== null &&
    ['GET', 'HEAD'].includes(method.toUpperCase())
  ) {
    throw new TypeError(
      `A ${method.toUpperCase()} route request cannot include a body.`,
    );
  }
  return new Request(url, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
};

export const jsonRequest = (
  url: string | URL,
  json: unknown,
  options: Omit<RouteRequestOptions, 'json'> = {},
): Request => routeRequest(url, { ...options, json });

export const multipartRequest = (
  url: string | URL,
  multipart: NonNullable<RouteRequestOptions['multipart']>,
  options: Omit<RouteRequestOptions, 'multipart'> = {},
): Request => routeRequest(url, { ...options, multipart });

export interface NextResponseObservation<TBody = unknown> {
  status: number;
  ok: boolean;
  redirected: boolean;
  headers: Record<string, string>;
  body: TBody;
}

export const observeNextResponse = async <TBody = unknown>(
  response: Response,
): Promise<NextResponseObservation<TBody>> => {
  const clone = response.clone();
  const contentType = clone.headers.get('content-type') ?? '';
  let body: unknown = null;
  if (clone.status !== 204 && clone.status !== 304) {
    const text = await clone.text();
    if (text) {
      if (
        contentType.includes('application/json') ||
        contentType.includes('+json')
      ) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      } else {
        body = text;
      }
    }
  }
  return {
    status: response.status,
    ok: response.ok,
    redirected: response.redirected,
    headers: Object.fromEntries(
      [...response.headers.entries()].sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
    body: body as TBody,
  };
};

export interface NextRouteOptions<
  TWorld,
  TParams extends Record<string, string | string[]> =
    Record<string, string | string[]>,
  TObservation = NextResponseObservation,
> {
  name?: string;
  handler: AppRouteHandler<TParams>;
  request:
    | Request
    | ((world: TWorld, context: RunContext) => Awaitable<Request>);
  params?:
    | TParams
    | ((world: TWorld) => Awaitable<TParams>);
  context?: (
    world: TWorld,
  ) => Awaitable<
    Omit<AppRouteContext<TParams>, 'params'>
  >;
  observe?: (
    response: Response,
    context: RunContext,
  ) => Awaitable<TObservation>;
  awaitWaitUntil?: boolean;
}

export const nextRoute = <
  TWorld,
  TParams extends Record<string, string | string[]> =
    Record<string, string | string[]>,
  TObservation = NextResponseObservation,
>(
  options: NextRouteOptions<TWorld, TParams, TObservation>,
): Authority<TWorld, Response> =>
  authority({
    name: options.name ?? 'next-route',
    async run(world, runContext) {
      const request =
        typeof options.request === 'function'
          ? await options.request(world, runContext)
          : options.request.clone();
      const params =
        typeof options.params === 'function'
          ? await options.params(world)
          : options.params ?? ({} as TParams);
      const additions = (await options.context?.(world)) ?? {};
      const pending: Promise<unknown>[] = [];
      const providedWaitUntil =
        typeof additions.waitUntil === 'function'
          ? (additions.waitUntil as (
              promise: Promise<unknown>,
            ) => void)
          : undefined;
      recordRouteBoundary('route-handler');
      const response = await options.handler(request, {
        ...additions,
        params: Promise.resolve(params),
        waitUntil(promise) {
          pending.push(promise);
          providedWaitUntil?.(promise);
        },
      });
      if (options.awaitWaitUntil !== false) {
        const outcomes = await Promise.allSettled(pending);
        const failures = outcomes
          .filter(
            (
              outcome,
            ): outcome is PromiseRejectedResult =>
              outcome.status === 'rejected',
          )
          .map(outcome => outcome.reason);
        if (failures.length > 0) {
          throw new AggregateError(
            failures,
            `Next.js route "${options.name ?? 'next-route'}" waitUntil work failed.`,
          );
        }
      } else if (pending.length > 0) {
        void Promise.allSettled(pending);
      }
      return response;
    },
    async observe(response, runContext) {
      return options.observe
        ? options.observe(response, runContext)
        : observeNextResponse(response);
    },
  });

export interface ServerActionOptions<
  TWorld,
  TResult,
  TObservation = TResult,
> {
  name?: string;
  action: (
    world: TWorld,
    context: RunContext,
  ) => Awaitable<TResult>;
  observe?: (
    result: TResult,
    context: RunContext,
  ) => Awaitable<TObservation>;
}

export const serverActionAuthority = <
  TWorld,
  TResult,
  TObservation = TResult,
>(
  options: ServerActionOptions<TWorld, TResult, TObservation>,
): Authority<TWorld, TObservation> =>
  authority({
    name: options.name ?? 'next-server-action',
    async run(world, context) {
      recordRouteBoundary('server-action');
      const result = await options.action(world, context);
      return options.observe
        ? options.observe(result, context)
        : (result as unknown as TObservation);
    },
  });

export const nextRouteTier = (
  options: { runs?: number } = {},
): Tier => {
  const metadata = new WeakMap<
    RunContext,
    RouteTierEvidence
  >();
  return defineTier({
    name: 'route',
    runs: options.runs,
    authoritative: true,
    async execute(input) {
      const evidence: RouteTierEvidence = {
        routeHandlers: 0,
        serverActions: 0,
      };
      const outcome = await routeTierStorage.run(
        evidence,
        async (): Promise<
          | {
              status: 'fulfilled';
              value: LawCaseResult;
            }
          | {
              status: 'rejected';
              reason: unknown;
            }
        > => {
          try {
            return {
              status: 'fulfilled',
              value: await input.execute(),
            };
          } catch (reason) {
            return { status: 'rejected', reason };
          }
        },
      );
      metadata.set(input.context, { ...evidence });
      if (
        evidence.routeHandlers === 0 &&
        evidence.serverActions === 0
      ) {
        const boundaryError =
          new RuleReplayConfigurationError(
            `Route tier for law "${input.law.id}" did not execute a Next.js route handler or server action. Use nextRoute() or serverActionAuthority() in this law.`,
          );
        if (outcome.status === 'rejected') {
          throw new AggregateError(
            [outcome.reason, boundaryError],
            `Law "${input.law.id}" failed without exercising its Next.js route boundary.`,
          );
        }
        throw boundaryError;
      }
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    },
    metadata(context) {
      const evidence = context
        ? metadata.get(context)
        : undefined;
      return {
        adapter: '@rulereplay/next',
        routeHandlers: evidence?.routeHandlers ?? 0,
        serverActions: evidence?.serverActions ?? 0,
      };
    },
  });
};
