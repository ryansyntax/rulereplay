import { createServer } from 'node:http';
import * as fc from 'fast-check';
import {
  clearRegistry,
  invariant,
  pure,
  runLaw,
  runLawTiers,
} from '@rulereplay/core';
import {
  browserAuthority,
  observeVisibleState,
  playwrightTier,
} from '@rulereplay/playwright';
import {
  describe,
  expect,
  it,
} from 'vitest';

describe.skipIf(process.env.RULEREPLAY_LIVE_BROWSER !== '1')(
  'live Chromium integration',
  () => {
    it('executes a real visible-state law in an isolated browser context', async () => {
      clearRegistry();
      const portal = browserAuthority({
        name: 'live-supplier-portal',
        start:
          'data:text/html,<main><h1 data-testid="status">RED</h1><ul><li data-testid="missing">custom-01</li></ul></main>',
        observe: ({ page }) =>
          observeVisibleState(page, {
            status: {
              testId: 'status',
              kind: 'text',
            },
            missing: {
              testId: 'missing',
              kind: 'texts',
              sort: true,
            },
          }),
      });
      const law = invariant({
        id: 'browser.live-visible-compliance',
        given: true,
        run: (world, context) =>
          portal.run(world, context),
        must: ({ result }) => {
          expect(result).toEqual({
            status: 'RED',
            missing: ['custom-01'],
          });
        },
      });
      const result = await runLaw(law, {
        tier: playwrightTier({
          runs: 1,
          screenshot: false,
          trace: false,
        }),
        runs: 1,
        seed: 1,
        cache: false,
        receipts: false,
      });
      expect(
        result.status,
        result.finding?.receipt.error.message,
      ).toBe('passed');
    });

    it('promotes the minimal pure contradiction through a real browser and HTTP server', async () => {
      clearRegistry();
      const requestedValues: number[] = [];
      const server = createServer((request, response) => {
        const url = new URL(
          request.url ?? '/',
          'http://127.0.0.1',
        );
        const value = Number(
          url.searchParams.get('value') ?? '0',
        );
        if (url.pathname === '/value') {
          requestedValues.push(value);
        }
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
        });
        response.end(
          `<main><output data-testid="value">${String(
            value,
          )}</output></main>`,
        );
      });
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          reject(error);
        };
        server.once('error', onError);
        server.listen(0, '127.0.0.1', () => {
          server.off('error', onError);
          resolve();
        });
      });
      try {
        const address = server.address();
        if (
          address === null ||
          typeof address === 'string'
        ) {
          throw new Error(
            'The browser test server did not expose a TCP address.',
          );
        }
        const baseURL = `http://127.0.0.1:${String(
          address.port,
        )}`;
        const portal = browserAuthority({
          name: 'live-minimal-counterexample-page',
          start: (world: number) =>
            `/value?value=${encodeURIComponent(
              String(world),
            )}`,
          observe: async ({ page }) =>
            Number(
              await page
                .getByTestId('value')
                .innerText(),
            ),
        });
        const law = invariant({
          id: 'browser.live-promotes-minimal-counterexample',
          given: fc.integer({ min: 0, max: 100 }),
          tiers: {
            browser: {
              promote: 'minimal-counterexamples',
            },
          },
          run: (world, context) =>
            context.tier === 'pure'
              ? world
              : portal.run(world, context),
          must: ({ result }) => {
            if (result !== 0) {
              throw new Error(
                'The visible value must remain zero.',
              );
            }
          },
        });

        const results = await runLawTiers(law, {
          tiers: [
            pure({ runs: 100 }),
            playwrightTier({
              baseURL,
              screenshot: false,
              trace: false,
            }),
          ],
          seed: 99,
          cache: false,
          receipts: false,
        });

        expect(
          results.map(result => ({
            tier: result.tier,
            status: result.status,
            world: result.finding?.receipt.world,
          })),
        ).toEqual([
          {
            tier: 'pure',
            status: 'failed',
            world: 1,
          },
          {
            tier: 'browser',
            status: 'failed',
            world: 1,
          },
        ]);
        expect(requestedValues).toEqual([1]);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close(error => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          });
        });
      }
    });
  },
);
