# @rulereplay/playwright

Playwright browser authorities, visible-state observations, generated-world
fixtures, artifacts, and replay for RuleReplay.

## Install

```bash
npm install --save-dev @rulereplay/core @rulereplay/playwright playwright
npx playwright install chromium
```

## Example

```ts
import {
  browserAuthority,
  observeVisibleState,
  playwrightTier,
} from '@rulereplay/playwright';

const browser = playwrightTier({
  baseURL: 'http://127.0.0.1:3000',
  screenshot: 'on-failure',
  trace: 'on-failure',
});

const summaryPage = browserAuthority({
  name: 'summary-page',
  start: world => `/orders/${world.orderId}`,
  observe: ({ page }) =>
    observeVisibleState(page, {
      status: '[data-testid="status"]',
    }),
});
```

Each authority receives an isolated page. Screenshots, traces, and browser logs
are retained according to the configured artifact policy. Every retained
artifact records its media type and SHA-256 digest so the Viewer can reject a
modified file before embedding it in a static report.

`playwrightTier()` fails closed unless the law actually executes at least one
`browserAuthority()`. Browser-context setup alone cannot be reported as browser
proof.

Requires Node.js 20.11 or newer and Playwright 1.x. Licensed under MIT.
