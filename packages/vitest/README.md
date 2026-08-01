# @rulereplay/vitest

Vitest registration, reporting, filtering, and receipt attachments for RuleReplay
laws.

## Install

```bash
npm install --save-dev @rulereplay/core @rulereplay/vitest vitest
```

## Example

```ts
import { registerRuleReplay } from '@rulereplay/vitest';
import { laws } from './laws.js';

registerRuleReplay(laws, {
  runs: 200,
  timeout: 30_000,
  attachHtmlReport: true,
});
```

Use `RULEREPLAY_LAW`, `RULEREPLAY_TAG`, or `RULEREPLAY_TIER` to select a law, tag, or
configured tier in CI. Export `RuleReplayReporter` from this package as a Vitest
reporter when a dedicated RuleReplay summary is desired.

Failed laws attach both the machine-readable receipt and a self-contained
`text/html` RuleReplay Viewer report through Vitest annotations. Set
`attachHtmlReport: false` only for reporters that cannot retain HTML
attachments.

Requires Node.js 20.11 or newer and Vitest 3 or 4. Licensed under MIT.
