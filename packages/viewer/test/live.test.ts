import {
  chromium,
  firefox,
  webkit,
} from 'playwright';
import type {
  Page,
} from 'playwright';
import {
  createFindingViewModel,
  createProjectViewModel,
} from '@rulereplay/view-model';
import {
  renderFindingHtml,
  renderProjectHtml,
} from '@rulereplay/viewer';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  invariantReceipt,
  raceReceipt,
  receiptsByKind,
} from '../../view-model/test/fixtures.js';

const browserTypes = {
  chromium,
  firefox,
  webkit,
} as const;

type BrowserName = keyof typeof browserTypes;

const selectedBrowsers = (): readonly BrowserName[] => {
  const selected =
    process.env.RULEREPLAY_VIEWER_BROWSERS
      ?.split(',')
      .map(value => value.trim())
      .filter(Boolean) ??
    Object.keys(browserTypes);
  for (const name of selected) {
    if (!(name in browserTypes)) {
      throw new Error(
        `Unsupported RuleReplay Viewer browser "${name}". Use chromium, firefox, or webkit.`,
      );
    }
  }
  return selected as BrowserName[];
};

const visualSignature = async (
  page: Page,
  screenshot: Buffer,
): Promise<string> =>
  page.evaluate(async source => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d', {
      willReadFrequently: true,
    });
    if (!context) {
      throw new Error(
        'Browser did not provide a visual regression canvas.',
      );
    }
    context.drawImage(image, 0, 0, 64, 64);
    const pixels = context.getImageData(
      0,
      0,
      64,
      64,
    ).data;
    let signature = '';
    for (
      let index = 0;
      index < pixels.length;
      index += 4
    ) {
      signature +=
        (pixels[index]! >> 5).toString(16) +
        (pixels[index + 1]! >> 5).toString(16) +
        (pixels[index + 2]! >> 5).toString(16) +
        (pixels[index + 3]! >> 7).toString(16);
    }
    return signature;
  }, `data:image/png;base64,${screenshot.toString('base64')}`);

const visualDifference = (
  left: string,
  right: string,
): number => {
  if (left.length !== right.length) return 1;
  let changed = 0;
  for (
    let index = 0;
    index < left.length;
    index += 1
  ) {
    if (left[index] !== right[index]) changed += 1;
  }
  return changed / left.length;
};

describe.skipIf(
  process.env.RULEREPLAY_LIVE_BROWSER !== '1',
)('live RuleReplay Viewer', () => {
  it(
    'is visually stable and keyboard-operable in Chromium, Firefox, and WebKit',
    {
      timeout: 60_000,
    },
    async () => {
      for (const browserName of selectedBrowsers()) {
        const browser = await browserTypes[
          browserName
        ].launch(
          browserName === 'chromium' &&
            process.env
              .RULEREPLAY_BROWSER_EXECUTABLE
            ? {
                executablePath:
                  process.env
                    .RULEREPLAY_BROWSER_EXECUTABLE,
              }
            : {},
        );
        const page = await browser.newPage({
          viewport: {
            width: 1_440,
            height: 1_100,
          },
          reducedMotion: 'reduce',
        });
        const errors: string[] = [];
        page.on('console', message => {
          if (message.type() === 'error') {
            errors.push(message.text());
          }
        });
        page.on('pageerror', error => {
          errors.push(error.message);
        });

        try {
          for (const receipt of Object.values(
            receiptsByKind,
          )) {
            await page.setContent(
              renderFindingHtml(
                createFindingViewModel({
                  receipt,
                }),
                {
                  mode: 'static',
                },
              ),
              {
                waitUntil: 'load',
              },
            );
            await page.evaluate(async () => {
              await document.fonts.ready;
              await new Promise<void>(resolve => {
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    resolve();
                  });
                });
              });
            });
            await page.screenshot({
              caret: 'initial',
            });
            const first = await page.screenshot({
              caret: 'initial',
            });
            const second = await page.screenshot({
              caret: 'initial',
            });
            const difference = visualDifference(
              await visualSignature(page, first),
              await visualSignature(page, second),
            );
            expect(
              difference,
              `${browserName} ${receipt.lawKind} screenshot changed without an evidence change`,
            ).toBeLessThan(0.08);
          }
          // WebKit's screenshot implementation injects a
          // temporary stylesheet that the report CSP correctly
          // rejects. Only page-generated errors belong to the
          // application assertion below.
          errors.length = 0;

          const project = createProjectViewModel({
            findings: [
              createFindingViewModel({
                receipt: invariantReceipt,
              }),
              createFindingViewModel({
                receipt: raceReceipt,
              }),
            ],
          });
          await page.setContent(
            renderProjectHtml(project, {
              mode: 'static',
            }),
            {
              waitUntil: 'load',
            },
          );
          await page
            .locator('[data-project-search]')
            .fill('revocation');
          expect(
            await page
              .locator(
                '[data-project-finding]:visible',
              )
              .count(),
          ).toBe(1);
          expect(
            await page
              .locator('[data-project-count]')
              .innerText(),
          ).toBe('1 finding');
          await page
            .locator('[data-project-reset]')
            .click();
          expect(
            await page
              .locator('[data-project-count]')
              .innerText(),
          ).toBe('2 findings');

          await page.setContent(
            renderFindingHtml(
              createFindingViewModel({
                receipt: raceReceipt,
              }),
              {
                mode: 'static',
              },
            ),
            {
              waitUntil: 'load',
            },
          );
          const selected = () =>
            page.locator(
              '[data-timeline-event][aria-selected="true"]',
            );
          const first =
            await selected().getAttribute(
              'data-timeline-event',
            );
          await page
            .locator('[data-event-next]')
            .click();
          expect(
            await selected().getAttribute(
              'data-timeline-event',
            ),
          ).not.toBe(first);
          await selected().press('ArrowDown');
          expect(
            await page.evaluate(() =>
              document.activeElement?.getAttribute(
                'data-timeline-event',
              ),
            ),
          ).toBe(
            await selected().getAttribute(
              'data-timeline-event',
            ),
          );

          await page
            .locator('[data-show-state]')
            .uncheck();
          expect(
            await page
              .locator('[data-state-details]:visible')
              .count(),
          ).toBe(0);
          expect(
            await page.locator('pre.raw-json').count(),
          ).toBe(0);
          const firstEvidence = page
            .locator('#evidence-title')
            .locator('xpath=ancestor::section[1]')
            .locator('details.evidence')
            .first();
          await firstEvidence
            .locator('summary')
            .click();
          await page
            .locator('pre.raw-json')
            .first()
            .waitFor({
              state: 'attached',
            });
          expect(
            await page.locator('pre.raw-json').count(),
          ).toBeGreaterThan(0);
          const initialTheme = await page
            .locator('html')
            .getAttribute('data-theme');
          await page
            .locator('[data-theme-toggle]')
            .click();
          expect(
            await page
              .locator('html')
              .getAttribute('data-theme'),
          ).not.toBe(initialTheme);

          await page.setViewportSize({
            width: 390,
            height: 844,
          });
          expect(
            await page.evaluate(
              () =>
                document.documentElement
                  .scrollWidth >
                document.documentElement
                  .clientWidth,
            ),
          ).toBe(false);
          expect(
            errors,
            `${browserName} emitted browser errors`,
          ).toEqual([]);
        } finally {
          await page.close();
          await browser.close();
        }
      }
    },
  );
});
